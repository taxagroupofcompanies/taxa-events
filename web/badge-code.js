const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function badgeLink(origin,event,id) {
  const url = new URL("/staff",origin);
  url.searchParams.set("event",event);
  url.searchParams.set("badge",id);
  return url.href;
}

export function readBadge(code,origin) {
  const value = code.trim();
  const legacy = value.replace(/^TAXA:/i,"");
  if (uuid.test(legacy)) return {id:legacy.toLowerCase()};
  try {
    const url = new URL(value);
    const id = url.searchParams.get("badge") ?? "";
    const event = url.searchParams.get("event") ?? "";
    if (url.origin === origin && url.pathname === "/staff" && uuid.test(id) && uuid.test(event)) {
      return {id:id.toLowerCase(),event:event.toLowerCase()};
    }
  } catch {
    // Unrelated QR codes may contain plain text.
  }
  return null;
}
