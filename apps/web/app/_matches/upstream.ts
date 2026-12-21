export function apiUrl(path: string) {
  return new URL(path, process.env.API_ORIGIN ?? "http://127.0.0.1:4000");
}

export function socketOrigin() {
  const url = new URL(process.env.WS_ORIGIN ?? apiUrl("/").origin);
  if (url.protocol === "http:") url.protocol = "ws:";
  if (url.protocol === "https:") url.protocol = "wss:";
  return url.origin;
}
