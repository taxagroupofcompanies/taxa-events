import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {DatabaseSync} from "node:sqlite";
import {PNG} from "pngjs";
import QRCode from "qrcode";
import jsQR from "jsqr";
import {badgeLink, readBadge} from "../web/badge-code.js";
import worker from "../dist/server/index.js";

const sqlite = new DatabaseSync(":memory:");
sqlite.exec(await readFile(new URL("../drizzle/0001_events.sql",import.meta.url),"utf8"));
const env = { STAFF_ACCESS_KEY: "test-only-key", DB: {
  prepare(sql) {
    const statement = sqlite.prepare(sql);
    return {bind(...values) {
      return {
        first: () => statement.get(...values),
        all: () => ({results:statement.all(...values)}),
        run: () => ({meta:statement.run(...values)})
      };
    }};
  }
}};
const origin="https://events.example.test";
let cookie;
async function request(path,status,body,authenticate=true) {
  const headers={Origin:origin,"Content-Type":"application/json"};
  if (cookie && authenticate) headers.Cookie=cookie;
  const response=await worker.fetch(new Request(origin+path,{headers,method:body?"POST":"GET",body:body && JSON.stringify(body)}),env);
  assert.equal(response.status,status, await response.clone().text().then(s=>s.slice(0,140)));
  if (response.headers.has("Set-Cookie")) cookie=response.headers.get("Set-Cookie").split(";")[0];
  return response;
}
for (const path of ["/","/staff","/style.css","/app.js","/logo.png"]) await request(path,200);
await request("/api/events",401);
await request("/api/login",401,{key:"invalid"});
await request("/api/login",200,{key:env.STAFF_ACCESS_KEY});
const {id:event}=await (await request("/api/events",201,{title:"Seminar",date:"2027-01-10",venue:"Sharjah",fee:"AED 50"})).json();
const {id:other}=await (await request("/api/events",201,{title:"Workshop",date:"2027-01-11",venue:"Sharjah"})).json();
await request("/api/event?id="+event,200,undefined,false);
const attendee={event,name:"Test Attendee",email:"attendee@example.test",phone:"+971 500000000",company:"Example",photo:"data:image/jpeg;base64,/9j/AAAA"};
await request("/api/register",201,attendee,false);
await request("/api/register",409,attendee,false);
await request("/api/attendees?event="+event,401,undefined,false);
const [row]=await (await request("/api/attendees?event="+event,200)).json();
assert(!("photo" in row));
const id=row.id;
await request("/api/check-in",409,{id,event});
await request("/api/payment-sent",200,{id,event});
await request("/api/approve",400,{id,event});
await request("/api/approve",200,{id,event,reference:"PAY-123"});
const qr=PNG.sync.read(await QRCode.toBuffer("TAXA:"+id,{width:230}));
assert.equal(jsQR(qr.data,qr.width,qr.height).data,"TAXA:"+id);
const badgeOrigin = "https://taxa-events.vercel.app";
const link = badgeLink(badgeOrigin,event,id);
const modules = QRCode.create(link,{errorCorrectionLevel:"M"}).modules;
const quiet = 4;
const pixel = Math.floor(246 / (modules.size + quiet * 2));
const badgeQr = PNG.sync.read(await QRCode.toBuffer(link,{scale:pixel,margin:quiet,errorCorrectionLevel:"M"}));
assert.deepEqual(readBadge(jsQR(badgeQr.data,badgeQr.width,badgeQr.height).data,badgeOrigin),{event,id});
assert.deepEqual(readBadge("TAXA:"+id,badgeOrigin),{id});
assert.deepEqual(readBadge(id,badgeOrigin),{id});
assert.equal(readBadge(link.replace("taxa-events.vercel.app","example.test"),badgeOrigin),null);
await request("/api/attendee?id="+id+"&event="+other,404);
await request("/api/check-in",200,{id,event});
await request("/api/check-in",409,{id,event});
const final=await (await request("/api/attendee?id="+id+"&event="+event,200)).json();
assert(final.checked_at && final.approved_at && final.payment_sent_at);
assert.equal(final.payment_ref,"PAY-123");
await request("/api/logout",200,{});
await request("/api/events",401);
console.log("Passed registration, protected staff access, payment review, QR round-trip and event-scoped attendance checks.");
