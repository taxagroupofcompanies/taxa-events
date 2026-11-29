import logo from "../web/logo.png";
import html from "../web/index.html";
import css from "../web/style.css";
import script from "../dist/client/app.txt";

const json = (data, status = 200) => Response.json(data, {status, headers: {"Cache-Control":"no-store"}});
const error = (message, status = 400) => json({error:message}, status);
const clean = (value, limit) => typeof value === "string" ? value.trim().slice(0, limit) : "";
const idPattern = /^[0-9a-f-]{36}$/;
const mime = {"html":"text/html; charset=utf-8","js":"text/javascript; charset=utf-8","css":"text/css; charset=utf-8","png":"image/png"};

async function signed(secret, expires) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), {name:"HMAC",hash:"SHA-256"}, false, ["sign"]);
  const bytes = await crypto.subtle.sign("HMAC", key, encoder.encode(String(expires)));
  return expires + "." + Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2,"0")).join("");
}
async function equal(a, b) {
  const digest = value => crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  const [left,right] = await Promise.all([digest(a),digest(b)]);
  return new Uint8Array(left).reduce((diff,n,i) => diff | (n ^ new Uint8Array(right)[i]),0) === 0;
}

async function route(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;
  if (!path.startsWith("/api/")) {
    const files = {"/":[html,"html"],"/register":[html,"html"],"/staff":[html,"html"],"/app.js":[script,"js"],"/style.css":[css,"css"],"/logo.png":[logo,"png"]};
    const file = Object.hasOwn(files,path) && files[path];
    if (!file || method !== "GET") return new Response("Page not found",{status:404});
    return new Response(file[0],{headers:{"Content-Type":mime[file[1]],"X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"}});
  }
  const db = env.DB;
  const query = (sql,...args) => db.prepare(sql).bind(...args);
  let body = {};
  if (method === "POST") {
    if (request.headers.get("Origin") !== url.origin) return error("Request origin is invalid.",403);
    if (!request.headers.get("Content-Type")?.startsWith("application/json")) return error("Expected JSON.",415);
    const reader = request.body?.getReader();
    if (!reader) return error("Missing request body.");
    const decoder = new TextDecoder();
    let size = 0;
    let raw = "";
    for (;;) {
      const {value,done} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 270000) {
        await reader.cancel();
        return error("The photo is too large.",413);
      }
      raw += decoder.decode(value,{stream:true});
    }
    try { body = JSON.parse(raw + decoder.decode()); } catch { return error("Invalid request."); }
    if (!body || typeof body !== "object" || Array.isArray(body)) return error("Invalid request.");
  }
  if (path === "/api/event" && method === "GET") {
    const event = await query("SELECT id,title,date,venue,fee FROM events WHERE id=?",url.searchParams.get("id")).first();
    return event ? json(event) : error("This registration link is unavailable.",404);
  }
  if (path === "/api/register" && method === "POST") {
    const name = clean(body.name,100), email = clean(body.email,150).toLowerCase(), phone = clean(body.phone,40), company = clean(body.company,120);
    const photo = typeof body.photo === "string" ? body.photo : "";
    if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !phone || !/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+=*$/.test(photo)) return error("Enter your name, email, phone and a valid photo.");
    if (typeof body.event !== "string" || !idPattern.test(body.event) || !await query("SELECT id FROM events WHERE id=?",body.event).first()) return error("This registration link is unavailable.",404);
    const result = await query("INSERT INTO attendees(id,event_id,name,email,phone,company,photo) VALUES(?,?,?,?,?,?,?) ON CONFLICT(event_id,email) DO NOTHING",crypto.randomUUID(),body.event,name,email,phone,company,photo).run();
    return result.meta.changes ? json({ok:true},201) : error("This email is already registered for this event.",409);
  }
  const secret = env.STAFF_ACCESS_KEY;
  if (!secret) return error("Staff access is awaiting setup.",503);
  if (path === "/api/login" && method === "POST") {
    if (!await equal(clean(body.key,256),secret)) return error("The staff access key is incorrect.",401);
    const session = await signed(secret,Date.now()+43200000);
    return Response.json({ok:true},{headers:{"Set-Cookie":"taxa_session="+session+"; Path=/api; HttpOnly; Secure; SameSite=Strict; Max-Age=43200","Cache-Control":"no-store"}});
  }
  if (path === "/api/logout" && method === "POST") return Response.json({ok:true},{headers:{"Set-Cookie":"taxa_session=; Path=/api; HttpOnly; Secure; SameSite=Strict; Max-Age=0"}});
  const session = request.headers.get("Cookie")?.match(/(?:^|; )taxa_session=(\d+\.[a-f0-9]{64})(?:;|$)/)?.[1];
  const expires = Number(session?.split(".")[0]);
  if (!session || expires < Date.now() || !await equal(session,await signed(secret,expires))) return error("Staff sign-in required.",401);
  if (path === "/api/events" && method === "GET") return json((await query("SELECT * FROM events ORDER BY date DESC, created_at DESC").all()).results);
  if (path === "/api/events" && method === "POST") {
    const title = clean(body.title,120), date = clean(body.date,10), venue = clean(body.venue,160), fee = clean(body.fee,50);
    if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !venue) return error("Enter an event name, date and venue.");
    const id = crypto.randomUUID();
    await query("INSERT INTO events(id,title,date,venue,fee) VALUES(?,?,?,?,?)",id,title,date,venue,fee).run();
    return json({id},201);
  }
  if (path === "/api/attendees" && method === "GET") {
    const records = await query("SELECT id,name,email,phone,company,payment_sent_at,payment_ref,approved_at,checked_at,created_at FROM attendees WHERE event_id=? ORDER BY created_at DESC",url.searchParams.get("event")).all();
    return json(records.results);
  }
  const id = method === "GET" ? url.searchParams.get("id") : body.id;
  const event = method === "GET" ? url.searchParams.get("event") : body.event;
  if (!idPattern.test(id) || !idPattern.test(event)) return error("Use a valid badge code and select the correct event.");
  const attendee = () => query("SELECT * FROM attendees WHERE id=? AND event_id=?",id,event).first();
  if (path === "/api/attendee" && method === "GET") {
    const row = await attendee();
    return row ? json(row) : error("No attendee found for this event.",404);
  }
  if (method !== "POST") return error("Endpoint not found.",404);
  if (path === "/api/payment-sent") await query("UPDATE attendees SET payment_sent_at=COALESCE(payment_sent_at,CURRENT_TIMESTAMP) WHERE id=? AND event_id=?",id,event).run();
  else if (path === "/api/approve") {
    const reference = clean(body.reference,120);
    if (!reference) return error("Enter the payment reference or confirmation note.");
    await query("UPDATE attendees SET payment_ref=?, approved_at=CURRENT_TIMESTAMP WHERE id=? AND event_id=? AND approved_at IS NULL",reference,id,event).run();
  } else if (path === "/api/check-in") {
    const result = await query("UPDATE attendees SET checked_at=CURRENT_TIMESTAMP WHERE id=? AND event_id=? AND approved_at IS NOT NULL AND checked_at IS NULL",id,event).run();
    if (!result.meta.changes) {
      const row = await attendee();
      return row ? error(row.checked_at ? "This attendee is already checked in." : "Payment approval is required before check-in.",409) : error("No attendee found for this event.",404);
    }
  } else return error("Endpoint not found.",404);
  const row = await attendee();
  return row ? json(row) : error("No attendee found for this event.",404);
}

export default {
  async fetch(request,env) {
    try { return await route(request,env); }
    catch (err) {
      const code = typeof err.code === "string" && /^[A-Z0-9_]{1,48}$/.test(err.code) ? err.code : "UNKNOWN";
      console.error("TAXA request failed", code);
      return error("The service encountered a problem. Please try again.",500);
    }
  }
};
