export function unknownChanges(error) {
  return (error?.message ?? error) === 'unknown method "Changes"';
}

// A core older than the two-commit request answers the unknown kind with "Unknown changes request."
export const rangeUnsupportedMessage = "The Moomux core on this computer can’t compare two commits yet. Update it there to use Compare commits.";
export const unknownChangesRequest = error => /unknown changes request/i.test(error?.message ?? error);

export function workingRequest(includeIgnored) {
  return includeIgnored ? { kind: "working", include_ignored: true } : { kind: "working" };
}

export function hasChangesContent(kind, data) {
  if (kind === "working")
    // A clean tree still needs an entry point for showing ignored files.
    return data?.ok !== false && Boolean(data?.supports_ignored || data?.patch || data?.hunkwork_files?.length || data?.truncated);
  return Boolean(data?.commits?.length);
}

export function remoteChangeReader(call, connection) {
  let state;
  return async (id, request) => {
    const generation = connection();
    if (generation === null) throw Error("The computer is disconnected.");
    if (state?.generation !== generation) state = { generation };
    const current = state;
    if (current.probe) await current.probe;
    if (generation !== connection()) throw Error("The connection changed.");
    if (current.unsupported) throw current.unsupported;
    const read = call("Changes", { id, request });
    // The first source read doubles as the capability check for concurrent readers.
    current.probe ??= read.then(() => {}, () => {});
    let result;
    try {
      result = await read;
    } catch (error) {
      if (unknownChanges(error)) current.unsupported = error;
      throw error;
    }
    if (generation !== connection()) throw Error("The connection changed.");
    return result;
  };
}

// A two-commit reply orders the pair old to new, whichever order they were asked in.
export function confirmRange(result, asked) {
  const { base_commit: older, revision: newer } = result;
  if (older === newer || ![older, newer].every(hash => asked.includes(hash)))
    throw Error("The computer did not confirm the requested commits.");
  return [older, newer];
}

export function olderChangesRequest(kind, page) {
  const request = { kind, offset: page.commits.length, head: page.head };
  if (page.unpushed_base) request.unpushed_base = page.unpushed_base;
  return request;
}
