// The session cookie can change in another tab while an older workspace remains open.
let displayedAccount: string | undefined;
export function setDisplayedAccount(id: string | undefined) {
  displayedAccount = id;
}
export function sessionFetch(url: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  if (
    displayedAccount &&
    url.startsWith("/api/") &&
    !url.startsWith("/api/auth/") &&
    !headers.has("X-Workspace-Owner")
  ) {
    headers.set("X-Workspace-Owner", displayedAccount);
  }
  return fetch(url, { ...init, headers });
}
