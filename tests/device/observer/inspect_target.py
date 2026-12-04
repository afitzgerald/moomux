"""Imported by Apple's LLDB Python, never by the iOS test or app."""
import json
import os
import time
from pathlib import Path
import lldb

def inspect(debugger):
    job=json.loads(Path(os.environ["REFRESH_JOB"]).read_text())
    def stage_note(label):
        with Path(job["result"]).with_suffix(".steps").open("a") as out:
            print(round(time.monotonic(),2),label,file=out)
    def diagnostic(message):
        # Return categories only; raw LLDB errors may include target descriptions.
        for reason in ("module not found", "undeclared identifier", "no known method",
                       "cannot initialize", "Couldn't lookup symbols"):
            if reason.lower() in (message or "").lower():
                return ": "+reason
        return ""
    def command(s,stage):
        stage_note(stage)
        r=lldb.SBCommandReturnObject()
        debugger.GetCommandInterpreter().HandleCommand(s,r)
        if not r.Succeeded():
            raise RuntimeError(stage+diagnostic(r.GetError()))
    debugger.SetAsync(False)
    proc=None
    try:
        target=debugger.GetSelectedTarget()
        proc=target.GetProcess()
        deadline = time.monotonic() + 30
        while proc.GetState() in (lldb.eStateConnected, lldb.eStateAttaching) and time.monotonic() < deadline:
            time.sleep(.1)
        if proc.GetState() != lldb.eStateStopped:
            state=lldb.SBDebugger.StateAsCString(proc.GetState())
            raise RuntimeError(f"attach did not stop: {state}; {target.GetNumModules()} modules loaded")
        image=target.FindModule(target.GetExecutable())
        if proc.GetProcessID()!=job["pid"] or (image.GetUUIDString() or "").upper()!=job["uuid"]:
            raise RuntimeError("attached image identity mismatch")
        options=lldb.SBExpressionOptions()
        options.SetLanguage(lldb.eLanguageTypeObjC_plus_plus)
        options.SetTimeoutInMicroSeconds(3500000)
        options.SetIgnoreBreakpoints(True)
        def evaluate(s,tag):
            stage_note(tag)
            v=target.EvaluateExpression(s,options)
            if not v.GetError().Success():
                # Do not expose expression contents, defaults or object descriptions.
                raise RuntimeError("LLDB expression failed: "+tag+diagnostic(v.GetError().GetCString()))
            return v.GetValueAsUnsigned()
        # Use the selected target's SDK for expression parsing.
        command("settings set target.sdk-path "+json.dumps(job["sdk"]),"select iPhoneOS SDK")
        for module in ("Foundation","ObjectiveC","Darwin","BackgroundTasks","UIKit"):
            command("expression -l objc++ -- @import "+module+";","import "+module)
        if not evaluate('(int)([[NSBundle mainBundle].bundleIdentifier isEqualToString:@"app.moomux.Moomux"] && [[UIApplication sharedApplication] isProtectedDataAvailable])',"target or protected data"):
            raise RuntimeError("target identity or protected data unavailable")
        # Cross-check the running code signature, not just the Mach-O UUID.
        hashbytes=",".join(str(b) for b in bytes.fromhex(job["cdhash"]))
        signature='''({ unsigned char h[20]={},want[20]={HASH}; unsigned int flags=0;
            auto fn=(int(*)(int,unsigned int,void*,size_t))dlsym(RTLD_DEFAULT,"csops");
            (int)(fn && fn(getpid(),0,&flags,4)==0 && (flags&4) &&
            fn(getpid(),5,h,20)==0 && memcmp(h,want,20)==0); })'''
        if not evaluate(signature.replace("HASH",hashbytes),"signed image"):
            raise RuntimeError("development signature not verified")
        # A private in-memory result slot. The callback only publishes after copying
        # the complete, privacy-filtered payload. Never wait on a semaphore in the app.
        body='''
            @autoreleasepool {
                NSArray *raw=(NSArray *)[[NSUserDefaults standardUserDefaults] objectForKey:@"phoneRefreshHosts"];
                BOOL scope=(!raw || [raw isKindOfClass:[NSArray class]]);
                if(scope) for(NSObject *h in raw) if(![h isKindOfClass:[NSString class]]) scope=NO;
                BOOL valid=scope && [requests isKindOfClass:[NSArray class]];
                NSMutableArray *pending=[NSMutableArray array];
                for(BGTaskRequest *req in requests){
                    NSString *ident=req.identifier;
                    if (![ident isEqualToString:@"app.moomux.Moomux.refresh"]) continue;
                    NSDate *date=req.earliestBeginDate;
                    [pending addObject:@{@"identifier":ident,@"kind":([req isKindOfClass:NSClassFromString(@"BGAppRefreshTaskRequest")] ? @"app-refresh" : @"other"),
                        @"earliest":date ? (id)@([date timeIntervalSince1970]) : (id)[NSNull null]}];
                }
                NSDictionary *out=@{@"ok":@(valid),@"hostCount":@(scope?(NSInteger)[raw count]:-1),
                    @"fixtureOnly":@(scope && [raw count]==1 && [(NSString *)[raw firstObject] isEqualToString:@"HOST"]),
                    @"pending":pending,@"sampledAt":@([[NSDate date] timeIntervalSince1970])};
                NSData *data=[NSJSONSerialization dataWithJSONObject:out options:0 error:nullptr];
                unsigned n=(unsigned)[data length];
                if(n && n<=8188) {memcpy((char*)PTR+4,[data bytes],n); __atomic_store_n((unsigned*)PTR,n,__ATOMIC_RELEASE);}
            }
        '''.replace("HOST",job["host"])
        expr='[(BGTaskScheduler *)[BGTaskScheduler sharedScheduler] getPendingTaskRequestsWithCompletionHandler:^(NSArray<BGTaskRequest *> *requests){'+body+'}];'
        # LLDB's top-level declaration persists in the target. An escaping
        # block must not refer to a transient expression's generated code.
        declaration="void deviceReadRefresh(void *PTR) { "+expr+" }"
        command("expression -l objc++ --top-level -- "+" ".join(declaration.splitlines()),"callback declaration")
        ptr=evaluate("(uintptr_t)calloc(1,8192)","allocate snapshot")
        if not ptr: raise RuntimeError("no snapshot buffer")
        evaluate('({ extern void deviceReadRefresh(void *); deviceReadRefresh((void*)'+hex(ptr)+'); 1; })',"enqueue callback")
        debugger.SetAsync(True)
        deadline=time.monotonic()+12
        while time.monotonic()<deadline:
            if not proc.Continue().Success():raise RuntimeError("cannot resume for callback")
            time.sleep(.25)
            if proc.GetState()!=lldb.eStateStopped and not proc.Stop().Success():raise RuntimeError("cannot pause for snapshot")
            while proc.GetState()!=lldb.eStateStopped and time.monotonic()<deadline:time.sleep(.03)
            err=lldb.SBError();n=proc.ReadUnsignedFromMemory(ptr,4,err)
            if not err.Success() or n>8188:raise RuntimeError("invalid result buffer")
            if n:
                data=proc.ReadMemory(ptr+4,n,err)
                if not err.Success():raise RuntimeError("snapshot read failed")
                result=json.loads(data)
                evaluate('({ free((void*)'+hex(ptr)+');1;})',"release snapshot")
                if not result['ok']: result['error']="invalid native scope or scheduler result"
                break
        else:raise RuntimeError("no asynchronous scheduler callback before timeout")
    except Exception as exc:
        reason = str(exc) if isinstance(exc,RuntimeError) else (
            f"{type(exc).__name__} at inspection line {exc.__traceback__.tb_lineno}")
        result={"ok":False,"error":reason}
    finally:
        if proc and proc.IsValid():
            stage_note("detach")
            if not proc.Detach(False).Success():
                reason = result.get("error", "snapshot collected")
                result = {"ok": False, "error": reason + "; debugger detach failed"}
    Path(job["result"]).write_text(json.dumps(result))
