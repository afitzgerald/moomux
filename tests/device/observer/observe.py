"""Physical device only. Start in the coordinated window; no device launch."""
import argparse
import hashlib
import json
import os
import plistlib
import re
import signal
import subprocess
import tempfile
import time
import uuid
from pathlib import Path
from urllib.parse import unquote,urlparse

HERE=Path(__file__).resolve().parent
UDID=os.environ["DEVICE_UDID"]  # the phone's hardware UDID
DEVICE=os.environ["DEVICE_ID"]  # its CoreDevice identifier (xcrun devicectl list devices)
APP="app.moomux.Moomux"
RUNNER="app.moomux.rotation-fixture.xctrunner"
MAIL="Documents/refresh-probe/"
REPO=next(p for p in HERE.parents if (p/".git").exists())
DONOR=Path(os.environ.get("DEVICE_DEV_INSTALL_DIR",REPO/".build/apple-checkpoint/rotation-device-development"))
def require(value,msg):
    if not value:raise RuntimeError(msg)
def atomic(path,value):
    tmp=path.with_suffix(".tmp");tmp.write_text(json.dumps(value));tmp.replace(path)
def core(*cmd):
    p=subprocess.run(["xcrun","devicectl","device",*cmd,"--device",UDID,"--timeout","8","--json-output","-"],
                     capture_output=True,timeout=14)
    try: doc=json.loads(p.stdout)
    except ValueError:raise RuntimeError("CoreDevice unavailable")
    if p.returncode or doc.get("info",{}).get("outcome")!="success":
        raise RuntimeError("CoreDevice "+str(doc.get("error",{}).get("code","unavailable")))
    result=doc["result"]
    require(result.get("deviceIdentifier",DEVICE).upper()==DEVICE,"wrong CoreDevice identity")
    return result
def copy(direction,src,dst):
    core("copy",direction,"--domain-type","appDataContainer","--domain-identifier",RUNNER,
         "--source",str(src),"--destination",str(dst))
def app_row(bundle):
    result=core("info","apps","--bundle-id",bundle,"--require-container-access","--include-container-paths")
    rows=[r for r in result["apps"] if r.get("bundleIdentifier",r.get("bundleID"))==bundle]
    require(len(rows)==1,"requested development container not accessible")
    return rows[0]
def bundle_path(value):
    parsed=urlparse(value)
    require(parsed.scheme in ("file","") and not parsed.netloc,"unexpected device URL")
    return unquote(parsed.path).removeprefix("/private").rstrip("/")
def identity():
    local=DONOR/"unpacked/Payload/Moomux.app"
    install=json.loads((DONOR/"install.json").read_text())["result"]
    require(install["deviceIdentifier"].upper()==DEVICE,"wrong install receipt")
    receipt,=install["installedApplications"]
    require(receipt["bundleID"]==APP,"wrong installed bundle")
    sign=subprocess.check_output(["codesign","-dvvv",local],stderr=subprocess.STDOUT,text=True)
    ent=plistlib.loads(subprocess.check_output(["codesign","-d","--entitlements","-","--xml",local],stderr=subprocess.DEVNULL))
    require(ent.get("get-task-allow") is True and ent["application-identifier"]==ent.get("com.apple.developer.team-identifier","")+"."+APP
            and "Authority=Apple Development:" in sign,"not the development build")
    subprocess.run(["codesign","--verify","--strict",local],capture_output=True,check=True)
    macho=subprocess.check_output(["xcrun","dwarfdump","--uuid",local/"Moomux"],text=True)
    return dict(uuid=re.search(r"UUID: ([A-F0-9-]+) \(arm64\)",macho)[1],cdhash=re.search(r"^CDHash=(\w+)$",sign,re.M)[1],
                path=bundle_path(receipt["installationURL"]))
def validate(q,run_id):
    if not isinstance(q,dict) or not isinstance(q.get("runID"),str) or q["runID"].lower()!=run_id:return False
    try:nonce=str(uuid.UUID(q["nonce"]))
    except (ValueError,KeyError,TypeError,AttributeError):return False
    if nonce!=q["nonce"].lower() or q.get("stage") not in ("baseline","paired","forgotten"):return False
    host=q.get("host")
    return isinstance(host,str) and (host=="127.0.0.1" or
        (re.fullmatch(r"127\.0\.0\.1:[1-9][0-9]{0,4}",host) is not None and 0<int(host.split(":")[1])<=65535 and not host.endswith(":45876")))
def debug(job,folder):
    cfg=folder/"job.json";output=folder/"sample.json"
    sdk=subprocess.check_output(["xcrun","--sdk","iphoneos","--show-sdk-path"],text=True).strip()
    atomic(cfg,dict(job,result=str(output),sdk=sdk))
    # No transcript from LLDB: neither personal defaults nor inferior stdout is retained.
    cmd=f"script import sys; sys.path.insert(0,{str(HERE)!r}); import inspect_target; inspect_target.inspect(lldb.debugger)"
    attach=["-o","settings set target.preload-symbols false","-o","settings set target.memory-module-load-level partial",
            "-o","script lldb.debugger.SetAsync(False)","-o","device select "+DEVICE,
            "-o","device process attach -p "+str(job["pid"])]
    p=subprocess.run(["xcrun","lldb","--no-lldbinit","-b",*attach,"-o",cmd,"-o","quit"],
        env=dict(os.environ,REFRESH_JOB=str(cfg),PYTHONDONTWRITEBYTECODE="1"),
        stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=48)
    require(p.returncode==0 and output.is_file(),"LLDB sample unavailable")
    return json.loads(output.read_text())
def snapshot(q,ident,folder):
    live=app_row(APP)
    path=bundle_path(live.get("url") or live.get("installationURL") or live.get("bundleURL") or "")
    require(path==ident["path"],"installation path differs from development install receipt")
    exe=path+"/Moomux"
    rows=core("info","processes","--search","Moomux")["runningProcesses"]
    matches=[r for r in rows if bundle_path(r.get("executable") or r.get("executableURL") or "")==exe]
    require(len(matches)==1,"no unique running process at exact app executable")
    pid=matches[0]["processIdentifier"]
    require(isinstance(pid,int) and pid>1,"invalid device PID")
    result=debug(dict(pid=pid,uuid=ident["uuid"],cdhash=ident["cdhash"],host=q["host"]),folder)
    if result.get("ok") is True:result["pid"]=pid
    return result
def main():
    parser=argparse.ArgumentParser();parser.add_argument("--run-dir",required=True,type=Path);args=parser.parse_args()
    run_id=str(uuid.UUID(os.environ["DEVICE_REFRESH_RUN"]))
    out=args.run_dir.resolve()/"scheduler-observer";out.mkdir(parents=True,exist_ok=False,mode=0o700)
    ident=identity();cache={};delivered=set();stop=False;last=None
    def status(msg):
        nonlocal last
        if msg!=last:atomic(out/"status.json",{"status":msg,"at":time.time()});last=msg
    def halt(*_):
        nonlocal stop
        stop=True
    signal.signal(signal.SIGTERM,halt);signal.signal(signal.SIGINT,halt)
    accessible=False
    status("waiting for runner")
    while not stop:
        try:
            if not accessible:
                app_row(RUNNER);accessible=True;status("runner eligible; awaiting matching request")
            with tempfile.TemporaryDirectory(dir=out) as scratch:
                folder=Path(scratch);mail=folder/"request.json"
                copy("from",MAIL+"request.json",mail)
                require(mail.stat().st_size<=2048,"oversized request")
                q=json.loads(mail.read_bytes())
                if not validate(q,run_id):status("ignored stale or invalid request")
                elif q["nonce"].lower() not in delivered:
                    nonce=q["nonce"].lower()
                    digest=hashlib.sha256(json.dumps(q,sort_keys=True).encode()).digest()
                    if nonce not in cache:
                        # Second independent successful read before attach, not file existence alone.
                        copy("from",MAIL+"request.json",folder/"confirm.json")
                        require(json.loads((folder/"confirm.json").read_bytes())==q,"request changed")
                        if stop:break
                        entry=dict(nonce=q["nonce"],stage=q["stage"],runID=q["runID"],ok=False,hostCount=-1,fixtureOnly=False,pending=[],sampledAt=time.time())
                        try:entry.update(snapshot(q,ident,folder))
                        except (RuntimeError,KeyError,ValueError,TypeError,subprocess.SubprocessError) as exc:
                            entry["error"]=str(exc) if isinstance(exc,RuntimeError) else "identity or debugger operation unavailable"
                        cache[nonce]=(digest,entry)
                        atomic(out/(nonce+".json"),entry)
                    require(cache[nonce][0]==digest,"nonce reused with different request")
                    response=folder/"response.json";atomic(response,cache[nonce][1])
                    # Never overwrite a newer stage's mailbox with an older response.
                    copy("from",MAIL+"request.json",folder/"latest.json")
                    require(json.loads((folder/"latest.json").read_bytes())==q,"stage advanced before delivery")
                    copy("to",response,MAIL+"response.json")
                    copy("from",MAIL+"response.json",folder/"echo.json")
                    require(json.loads((folder/"echo.json").read_bytes())==cache[nonce][1],"response readback mismatch")
                    delivered.add(nonce);status("response verified: "+q["stage"])
        except (RuntimeError,ValueError,KeyError,TypeError,OSError,subprocess.SubprocessError) as exc:
            status(str(exc) if isinstance(exc,RuntimeError) else "mailbox not ready")
        time.sleep(.45)
if __name__=="__main__":main()
