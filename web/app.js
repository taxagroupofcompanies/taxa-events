import QRCode from "qrcode";
import jsQR from "jsqr";
import {badgeLink,readBadge} from "./badge-code.js";

const app = document.querySelector("#app");
const maxPhotoBytes = 2_000_000;
const photoLimitMessage = "Choose a photo that is 2 MB or smaller.";
const byId = id => document.getElementById(id);
const escape = value => String(value ?? "").replace(/[&<>"']/g, char => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
const attrs = (fields) => Object.fromEntries(new FormData(fields));
const date = value => new Date(value+"T12:00:00Z").toLocaleDateString("en-AE",{dateStyle:"long",timeZone:"Asia/Dubai"});
const time = value => new Date(value.replace(" ","T")+"Z").toLocaleString("en-AE",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Dubai"});
let events = [], attendees = [], selected = "", stream, cameraRun = 0;
const event = () => events.find(item => item.id === selected);
const registration = () => new URL("/register?event="+encodeURIComponent(selected), location.origin).href;

async function api(path, body) {
  const response = await fetch("/api/"+path, body === undefined ? {} : {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error),{status:response.status});
  return data;
}
function show(content) {
  stopCamera();
  app.innerHTML = content;
  app.setAttribute("aria-busy","false");
}
function message(id,text,ok=false) {
  const node = byId(id);
  if (node) {
    node.textContent = text;
    node.classList.toggle("good",ok);
  }
}
function form(id, action, feedback) {
  const node = byId(id);
  node.addEventListener("submit",async e => {
    e.preventDefault();
    const button = e.submitter ?? node.querySelector("button");
    button.disabled = true;
    message(feedback,"");
    try { await action(node); }
    catch (err) { message(feedback,err.message); }
    finally { button.disabled = false; }
  });
}
function click(id, action, feedback) {
  const button = byId(id);
  button?.addEventListener("click",async () => {
    button.disabled = true;
    try { await action(); }
    catch (err) { message(feedback,err.message); }
    finally { button.disabled = false; }
  });
}
function status(row) {
  if (row.checked_at) return "Checked in";
  if (row.approved_at) return "Approved";
  if (row.payment_sent_at) return "Awaiting payment";
  return "New registration";
}
function loadImage(source) {
  return new Promise((resolve,reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Choose a supported image, such as JPG or PNG."));
    img.src = source;
  });
}
function cover(ctx,img,x,y,size) {
  const side = Math.min(img.width,img.height);
  ctx.drawImage(img,(img.width-side)/2,(img.height-side)/2,side,side,x,y,size,size);
}
async function photo(file) {
  if (!file?.size) throw new Error("Choose an image file.");
  if (file.size > maxPhotoBytes) throw new Error(photoLimitMessage);
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const canvas = Object.assign(document.createElement("canvas"),{width:480,height:480});
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "white";
    ctx.fillRect(0,0,480,480);
    cover(ctx,img,0,0,480);
    let image = canvas.toDataURL("image/jpeg",.82);
    if (image.length > 240000) image = canvas.toDataURL("image/jpeg",.58);
    return image;
  } finally { URL.revokeObjectURL(url); }
}

async function register() {
  const id = new URLSearchParams(location.search).get("event");
  const item = await api("event?id="+encodeURIComponent(id || ""));
  show('<section class="hero"><span class="kicker">TAXA Group • Event registration</span><h1>'+escape(item.title)+'</h1><p>'+escape(date(item.date))+' · '+escape(item.venue)+(item.fee ? ' · '+escape(item.fee) : '')+'</p></section>'
    +'<section class="panel narrow"><h2>Attendee details</h2><p class="upload-note"><strong>Before you start</strong> Have a badge photo ready. The maximum file size is 2 MB.</p><p class="muted">TAXA Group staff will use these details to contact you about payment and prepare your event badge.</p>'
    +'<form id="registration" class="grid"><label>Full name<input name="name" autocomplete="name" required maxlength="100"></label><label>Email address<input type="email" name="email" autocomplete="email" required maxlength="150"></label>'
    +'<label>Phone number<input type="tel" name="phone" autocomplete="tel" required maxlength="40"></label><label>Company (optional)<input name="company" autocomplete="organization" maxlength="120"></label>'
    +'<label class="full">Badge photo<input type="file" name="photo" accept="image/*" aria-describedby="photo-limit" required><span id="photo-limit" class="muted">Maximum file size: 2 MB</span></label><div class="full"><button>Submit registration</button><p class="notice" id="registration-message" role="status"></p></div></form></section>');
  byId("registration").elements.photo.addEventListener("change", event => {
    const file = event.target.files[0];
    message("registration-message", file?.size > maxPhotoBytes ? photoLimitMessage : "");
  });
  form("registration",async node => {
    const values = attrs(node);
    await api("register",{...values,event:item.id,photo:await photo(values.photo)});
    show('<section class="hero"><span class="kicker">Registration received</span><h1>Thank you, '+escape(values.name)+'.</h1><p>TAXA Group staff will contact you with the payment details for '+escape(item.title)+'.</p></section>');
  },"registration-message");
}

function login(text="") {
  show('<section class="hero"><span class="kicker">TAXA Group</span><h1>Event workspace</h1><p>Manage registrations, issue attendee badges and record attendance.</p></section>'
    +'<section class="panel narrow"><h2>Staff sign-in</h2><form id="login"><label>Staff access key<input name="key" type="password" required autocomplete="current-password"></label><button class="spaced">Sign in</button><p class="notice" id="login-message" role="status"></p></form></section>');
  message("login-message",text);
  form("login",async node => {
    await api("login",attrs(node));
    await staff();
  },"login-message");
}
async function staff() {
  try { events = await api("events"); }
  catch (err) {
    if (err.status === 401 || err.status === 503) return login(err.status === 503 ? err.message : "");
    throw err;
  }
  const scanned = readBadge(location.href,location.origin);
  if (scanned && events.some(item => item.id === scanned.event)) selected = scanned.event;
  if (!event()) selected = events[0]?.id || "";
  show('<section class="hero"><span class="kicker">TAXA Group • Staff workspace</span><h1>Event operations</h1><p>Track registrations, payments and check-ins across your events.</p></section>'
    +'<div class="toolbar"><label>Event<select id="event-select" '+(!events.length ? "disabled" : "")+'>'
    +(events.length ? events.map(item => '<option value="'+item.id+'" '+(item.id === selected ? "selected" : "")+'>'+escape(item.title)+' · '+escape(date(item.date))+'</option>').join("") : '<option>No events yet</option>')
    +'</select></label><button id="create" class="secondary">Create event</button><button id="logout" class="secondary">Sign out</button></div>'
    +'<p id="staff-message" class="notice" role="status"></p><div id="event-work"></div><dialog id="modal"></dialog>');
  click("create",createEvent,"staff-message");
  click("logout",async () => { await api("logout",{}); events=[]; attendees=[]; selected=""; login(); },"staff-message");
  byId("event-select").onchange = e => { selected=e.target.value; eventWorkspace().catch(err => message("staff-message",err.message)); };
  await eventWorkspace();
  if (scanned) {
    history.replaceState(null,"","/staff");
    try { await verifyBadge(scanned); }
    catch (error) { message("staff-message",error.message); }
  }
}

function dialog(content) {
  const modal = byId("modal");
  modal.innerHTML = '<div class="row between"><strong>TAXA Group</strong><button class="secondary" id="close-modal">Close</button></div><div class="spaced">'+content+'</div>';
  if (!modal.open) modal.showModal();
  byId("close-modal").onclick = () => modal.close();
}
function createEvent() {
  dialog('<h2>Create an event</h2><form id="create-form" class="grid"><label class="full">Event name<input name="title" required maxlength="120"></label>'
    +'<label>Date<input name="date" type="date" required></label><label>Fee (optional)<input name="fee" placeholder="e.g. AED 100" maxlength="50"></label>'
    +'<label class="full">Venue<input name="venue" required maxlength="160"></label><div class="full"><button>Create event</button><p id="create-message" class="notice" role="status"></p></div></form>');
  form("create-form",async node => {
    selected = (await api("events",attrs(node))).id;
    byId("modal").close();
    await staff();
  },"create-message");
}
async function eventWorkspace() {
  stopCamera();
  const container = byId("event-work"), item = event();
  if (!item) {
    container.innerHTML='<section class="panel"><h2>Your events</h2><p class="muted">Create your first event to get a registration link.</p></section>';
    return;
  }
  container.innerHTML='<section class="panel"><div class="row between"><div><h2>'+escape(item.title)+'</h2><p class="muted">'+escape(date(item.date))+' · '+escape(item.venue)+(item.fee ? ' · '+escape(item.fee) : '')+'</p></div>'
    +'<div class="row"><a class="button secondary" href="'+registration()+'" target="_blank" rel="noopener">Open registration</a><button id="copy-link">Copy registration link</button></div></div><p id="link-message" class="notice" role="status"></p></section>'
    +'<div id="stats" class="stats"></div><div class="split"><section class="panel"><h2>Event check-in</h2><p class="muted">Scan a badge QR or enter the code. Verify the attendee before marking attendance.</p>'
    +'<button id="camera" class="secondary">Start camera</button><video id="preview" playsinline muted hidden></video>'
    +'<form id="lookup" class="row lookup spaced"><input name="id" aria-label="Badge code" placeholder="Badge code" required><button>Verify</button></form><p id="scan-message" class="notice" role="status"></p></section>'
    +'<section class="panel"><div class="row between"><h2>Registrations</h2><button id="refresh" class="secondary">Refresh</button></div><label>Search attendees<input id="search" type="search" placeholder="Name, email or company"></label><p id="list-message" class="notice" role="status"></p><div id="list"></div></section></div>';
  click("copy-link",async () => {
    try { await navigator.clipboard.writeText(registration()); message("link-message","Registration link copied.",true); }
    catch { message("link-message",registration(),true); }
  },"link-message");
  click("refresh",refresh,"list-message");
  click("camera",camera,"scan-message");
  form("lookup",node => verify(attrs(node).id.trim()),"scan-message");
  byId("search").oninput = list;
  await refresh();
}
async function refresh() {
  const id = selected;
  const rows = await api("attendees?event="+encodeURIComponent(id));
  if (id !== selected || !byId("list")) return;
  attendees = rows;
  list();
}
function list() {
  const find = byId("search").value.trim().toLowerCase();
  const rows = attendees.filter(row => [row.name,row.email,row.company].some(value => value.toLowerCase().includes(find)));
  const stats = [["Registrations",attendees.length],["Pending payment",attendees.filter(row => !row.approved_at).length],["Approved",attendees.filter(row => row.approved_at).length],["Checked in",attendees.filter(row => row.checked_at).length]];
  byId("stats").innerHTML = stats.map(([label,n]) => '<div class="stat"><b>'+n+'</b><span>'+label+'</span></div>').join("");
  byId("list").innerHTML = rows.length ? '<div class="table-wrap"><table><thead><tr><th>Attendee</th><th>Status</th><th></th></tr></thead><tbody>'
    +rows.map(row => '<tr><td><strong>'+escape(row.name)+'</strong><small>'+escape(row.email)+'</small></td><td><span class="pill '+(row.approved_at ? "good" : "")+'">'+status(row)+'</span></td><td><button class="secondary" data-id="'+row.id+'">Review</button></td></tr>').join("")
    +'</tbody></table></div>' : '<p class="empty">'+(find ? "No attendees match your search." : "Submitted registrations appear here.")+'</p>';
  byId("list").querySelectorAll("[data-id]").forEach(button => button.onclick = () => details(button.dataset.id).catch(err => message("list-message",err.message)));
}
async function getAttendee(id,eventId) {
  return api("attendee?id="+encodeURIComponent(id)+"&event="+encodeURIComponent(eventId));
}
async function details(id) {
  const eventId = selected;
  const row = await getAttendee(id,eventId);
  if (eventId !== selected) return;
  dialog('<h2>'+escape(row.name)+'</h2><span class="pill '+(row.approved_at ? "good" : "")+'">'+status(row)+'</span><div class="detail"><img class="photo" src="'+escape(row.photo)+'" alt="Attendee photo"><div>'
    +'<p><a href="mailto:'+encodeURIComponent(row.email)+'">'+escape(row.email)+'</a></p><p>'+escape(row.phone)+'</p><p>'+escape(row.company)+'</p></div></div>'
    +(row.payment_sent_at ? '<p>Payment instructions sent '+escape(time(row.payment_sent_at))+'</p>' : '')
    +(row.approved_at ? '<p>Payment confirmation: '+escape(row.payment_ref)+'</p><p>Approved '+escape(time(row.approved_at))+'</p><button id="badge">Download photo badge</button>' :
    '<div class="row"><a class="button secondary" href="mailto:'+encodeURIComponent(row.email)+'?subject='+encodeURIComponent("Payment details for "+event().title)+'">Open payment email</a>'
    +(!row.payment_sent_at ? '<button id="sent" class="secondary">Mark instructions sent</button>' : '')+'</div>'
    +'<form id="approve" class="spaced"><label>Payment reference or confirmation note<input name="reference" required maxlength="120"></label><button class="spaced">Confirm payment and approve</button></form>')
    +(row.checked_at ? '<p class="spaced">Checked in '+escape(time(row.checked_at))+'</p>' : '')+'<p id="detail-message" class="notice" role="status"></p>');
  const update = async (action, fields={}) => {
    await api(action,{...fields,id,event:eventId});
    await refresh();
    await details(id);
  };
  click("sent",() => update("payment-sent"),"detail-message");
  if (byId("approve")) form("approve",node => update("approve",attrs(node)),"detail-message");
  click("badge",() => badge(row,event()),"detail-message");
}

async function badge(row,item) {
  const canvas = Object.assign(document.createElement("canvas"), {width:720,height:1080});
  const ctx = canvas.getContext("2d");
  const [portrait,logo] = await Promise.all([loadImage(row.photo),loadImage("/logo.png")]);
  const burgundy = "#4b171b", gold = "#be8f47", cream = "#fbf7ef", ink = "#331c20";

  function card(x,y,width,height,radius,color) {
    ctx.beginPath();
    ctx.roundRect(x,y,width,height,radius);
    ctx.fillStyle = color;
    ctx.fill();
  }
  function text(value,x,y,font,color,width,align="center") {
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(value,x,y,width);
  }

  ctx.fillStyle = cream;
  ctx.fillRect(0,0,720,1080);
  const header = ctx.createLinearGradient(0,0,720,330);
  header.addColorStop(0,"#2b0e13");
  header.addColorStop(1,"#63272c");
  ctx.fillStyle = header;
  ctx.fillRect(0,0,720,333);
  ctx.fillStyle = gold;
  ctx.fillRect(0,0,720,8);
  ctx.fillRect(0,333,720,3);

  ctx.strokeStyle = "#e5be8040";
  ctx.lineWidth = 1.5;
  for (const radius of [92,120,148]) {
    for (const x of [0,720]) {
      ctx.beginPath();
      ctx.arc(x,166,radius,0,Math.PI*2);
      ctx.stroke();
    }
  }
  card(268,35,184,124,13,"#fff");
  const logoHeight=110, logoWidth=logo.width*logoHeight/logo.height;
  ctx.drawImage(logo,360-logoWidth/2,42,logoWidth,logoHeight);
  ctx.letterSpacing="3px";
  text("ATTENDEE PASS",360,205,"700 21px system-ui", "#f6d7a5",580);
  ctx.letterSpacing="0px";

  card(225,236,270,270,28,gold);
  card(229,240,262,262,25,"#fff");
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(235,246,250,250,21);
  ctx.clip();
  cover(ctx,portrait,235,246,250);
  ctx.restore();

  text(row.name,360,578,"700 61px Georgia",ink,608);
  text(item.title,360,630,"600 30px system-ui",burgundy,610);
  text(date(item.date),360,670,"500 24px system-ui","#6c5658",610);

  card(48,712,624,280,24,"#f0e6d7");
  ctx.fillStyle = gold;
  ctx.fillRect(80,765,36,3);
  text("Event check-in",80,813,"700 34px Georgia",burgundy,292,"left");
  text("Scan this QR code",80,856,"500 22px system-ui","#674f50",270,"left");
  text("at the entrance.",80,885,"500 22px system-ui","#674f50",270,"left");

  // Whole-pixel modules and a four-module white margin keep the exported QR sharp.
  const modules = QRCode.create(badgeLink(location.origin,item.id,row.id),{errorCorrectionLevel:"M"}).modules;
  const quiet = 4, pixel = Math.floor(246 / (modules.size + quiet * 2));
  const qrSize = (modules.size + quiet * 2) * pixel;
  const qrX = 527 - qrSize / 2, qrY = 852 - qrSize / 2;
  card(400,725,254,254,14,"#fff");
  ctx.fillStyle = "#141414";
  for (let r=0;r<modules.size;r++) {
    for (let c=0;c<modules.size;c++) {
      if (modules.get(r,c)) ctx.fillRect(qrX+(quiet+c)*pixel,qrY+(quiet+r)*pixel,pixel,pixel);
    }
  }

  ctx.fillStyle = burgundy;
  ctx.fillRect(0,1015,720,65);
  text("BADGE CODE   "+row.id,360,1054,"500 17px monospace","#fff7e7",670);
  const download = Object.assign(document.createElement("a"), {
    href:canvas.toDataURL("image/png"),download:"TAXA-badge-"+row.id.slice(0,8)+".png"
  });
  download.click();
}
async function verify(text) {
  const code = readBadge(text,location.origin);
  if (!code) throw new Error("This is not a TAXA attendee badge. Scan the QR on the badge or enter its printed code.");
  await verifyBadge(code);
}
async function verifyBadge({id,event:badgeEvent}) {
  const eventId=selected;
  if (badgeEvent && badgeEvent !== eventId) throw new Error("This badge is for a different event. Select that event before checking in.");
  const row=await getAttendee(id,eventId);
  if (eventId !== selected) return;
  dialog('<h2>'+escape(row.name)+'</h2><div class="detail"><img class="photo" src="'+escape(row.photo)+'" alt="Attendee photo"><div><span class="pill '+(row.approved_at ? "good" : "")+'">'+status(row)+'</span><p class="spaced">'+escape(event().title)+'</p></div></div>'
    +(row.checked_at ? '<p>Attendance was recorded at '+escape(time(row.checked_at))+'.</p>' : row.approved_at ? '<button id="check">Mark attendance</button>' : '<p>Payment approval is required before check-in.</p>')
    +'<p id="verify-message" class="notice" role="status"></p>');
  click("check",async () => {
    await api("check-in",{id,event:eventId});
    await refresh();
    await verify(id);
  },"verify-message");
}
function stopCamera() {
  cameraRun++;
  stream?.getTracks().forEach(track => track.stop());
  stream = undefined;
  const video=byId("preview"), button=byId("camera");
  if (video) { video.srcObject=null; video.hidden=true; }
  if (button) button.textContent="Start camera";
}
async function camera() {
  if (stream) return stopCamera();
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("Camera access is unavailable. Enter the badge code to verify.");
  const run=++cameraRun;
  const access=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:"environment"}},audio:false});
  if (run !== cameraRun) { access.getTracks().forEach(track => track.stop()); return; }
  stream=access;
  const video=byId("preview"), button=byId("camera");
  video.srcObject=stream; video.hidden=false;
  try { await video.play(); }
  catch (err) { stopCamera(); throw err; }
  button.textContent="Stop camera";
  const canvas=document.createElement("canvas"), ctx=canvas.getContext("2d",{willReadFrequently:true});
  function scan() {
    if (run !== cameraRun) return;
    if (video.videoWidth) {
      canvas.width=Math.min(video.videoWidth,800);
      canvas.height=Math.round(video.videoHeight*canvas.width/video.videoWidth);
      ctx.drawImage(video,0,0,canvas.width,canvas.height);
      const frame=ctx.getImageData(0,0,canvas.width,canvas.height);
      const result=jsQR(frame.data,frame.width,frame.height);
      if (result) {
        const code = readBadge(result.data,location.origin);
        if (code) {
          stopCamera();
          verifyBadge(code).catch(err => message("scan-message",err.message));
          return;
        }
        message("scan-message","This QR is not a TAXA attendee badge. Keep the badge QR in view.");
      }
    }
    setTimeout(scan,140);
  }
  scan();
}

const path=location.pathname;
if (path === "/register") register().catch(err => show('<section class="panel"><h2>Registration unavailable</h2><p>'+escape(err.message)+'</p></section>'));
else if (path === "/staff") staff().catch(err => show('<section class="panel"><h2>Staff workspace</h2><p>'+escape(err.message)+'</p></section>'));
else show('<section class="hero"><span class="kicker">TAXA Group of Companies • UAE</span><h1>Event Desk</h1><p>Use the registration link from your event invitation to submit your details and photo.</p><a class="button" href="/staff">Open staff workspace</a></section>');
