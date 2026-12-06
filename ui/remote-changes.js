export function unknownChanges(error) {
  return (error?.message ?? error) === 'unknown method "Changes"';
}

export function hasChangesContent(kind, data) {
  if (kind === "working")
    return data?.ok !== false && Boolean(data?.patch || data?.hunkwork_files?.length || data?.truncated);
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

export function olderChangesRequest(kind, page) {
  const request = { kind, offset: page.commits.length, head: page.head };
  if (page.unpushed_base) request.unpushed_base = page.unpushed_base;
  return request;
}
