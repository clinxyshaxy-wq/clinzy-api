
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#080b16">
<title>CLINZY NUMBERS</title>
<style>
:root{--bg:#080b16;--panel:#11182b;--panel2:#151f36;--border:#26334f;--blue:#477bff;--purple:#9561ff;--text:#f5f7ff;--muted:#94a2bd;--green:#38d99a;--red:#ff657b}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
button,input,select{font:inherit}
button{border:0;border-radius:12px;padding:14px;color:white;background:linear-gradient(110deg,var(--blue),var(--purple));font-weight:800;cursor:pointer}
button:disabled{opacity:.45;cursor:not-allowed}
input,select{width:100%;padding:14px;margin:7px 0 15px;color:white;background:#0b1223;border:1px solid var(--border);border-radius:11px;outline:none}
option{background:#11182b}
label{display:block;color:#b7c3da;font-size:12px;font-weight:700}
h1{font-size:26px}h2{font-size:19px}h3{font-size:15px}
p{line-height:1.5}
.hidden{display:none!important}
.muted,.small{color:var(--muted);font-size:12px}
.wrap{max-width:620px;margin:auto;padding:16px 15px 105px}
.topbar{display:flex;justify-content:space-between;align-items:center;padding:12px 0 22px}
.brand{font-size:19px;font-weight:1000;letter-spacing:1px}
.brand span,.auth-logo span{color:#a17bff}
.avatar{width:40px;height:40px;border-radius:50%;display:grid;place-items:center;background:linear-gradient(135deg,var(--blue),var(--purple));font-weight:900}
.card{background:linear-gradient(145deg,var(--panel),#0e1527);border:1px solid var(--border);border-radius:18px;padding:17px;margin-bottom:15px}
.hero{background:linear-gradient(130deg,#1c2d59,#302052);border:1px solid #5265a0;border-radius:20px;padding:20px;margin-bottom:17px}
.balance{font-size:32px;font-weight:900;margin:12px 0}
.row{display:flex;gap:10px;align-items:center}
.row>*{flex:1;min-width:0}
.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:11px}
.tile{background:var(--panel);border:1px solid var(--border);border-radius:15px;padding:15px;min-height:85px}
.tile strong{display:block;margin-top:9px}
.provider{border:1px solid #6551a2;background:linear-gradient(135deg,#201b3d,#11182b);border-radius:16px;padding:16px;margin-bottom:14px}
.provider.sms{border-color:#345e9b;background:linear-gradient(135deg,#142b49,#11182b)}
.status{font-size:12px;color:#aab8d2;line-height:1.5;overflow-wrap:anywhere}
.notice,.status-box{padding:12px;border-radius:11px;background:#18243a;color:#b9c8e2;font-size:12px;margin:12px 0;overflow-wrap:anywhere}
.price{font-size:25px;font-weight:900;margin:8px 0}
.page{display:none}.page.active{display:block}
.nav{position:fixed;bottom:0;left:0;right:0;display:flex;justify-content:space-around;background:#0d1425;border-top:1px solid var(--border);padding:9px 4px calc(9px + env(safe-area-inset-bottom));z-index:10}
.nav button{background:transparent;color:var(--muted);padding:8px 5px;font-size:10px}
.nav button.active{color:white}
.nav span{display:block;font-size:18px;margin-bottom:3px}
.rental{background:#0b1324;border:1px solid var(--border);border-radius:13px;padding:13px;margin:10px 0;overflow-wrap:anywhere}
.rental strong{font-size:17px}
.rental button{margin:5px 4px 0 0;padding:10px;font-size:11px}
.full{width:100%}
.auth{max-width:440px;margin:35px auto;padding:18px}
.auth-logo{text-align:center;font-size:27px;font-weight:1000;margin:30px 0}
.secondary{background:#202b42}
.danger{background:#44283b}
footer{text-align:center;color:#60708d;font-size:11px;padding:25px}
hr{border:0;border-top:1px solid var(--border);margin:18px 0}
@media(min-width:650px){.wrap{padding-top:25px}}
</style>
</head>
<body>

<div id="loginPanel" class="auth">
 <div class="auth-logo">CLINZY <span>NUMBERS</span></div>
 <div class="card">
  <h2 id="authHeading">Welcome back</h2>
  <p class="muted">Sign in to your CLINZY account.</p>
  <form id="loginForm">
   <label>Email address</label>
   <input id="emailInput" type="email" autocomplete="email" required>
   <label>Password</label>
   <input id="passwordInput" type="password" autocomplete="current-password" required>
   <button class="full" type="submit">SIGN IN</button>
  </form>
  <form id="registerForm" class="hidden">
   <label>Username</label>
   <input id="usernameInput" minlength="3" maxlength="20" required>
   <label>Email address</label>
   <input id="registerEmail" type="email" required>
   <label>Password</label>
   <input id="registerPassword" type="password" minlength="8" required>
   <button class="full" type="submit">CREATE ACCOUNT</button>
  </form>
  <p id="authStatus" class="status"></p>
  <button id="showRegisterButton" class="full">CREATE ACCOUNT</button>
  <button id="backToLoginButton" class="full secondary hidden" style="margin-top:8px">BACK TO LOGIN</button>
  <button id="forgotPassword" class="full secondary" style="margin-top:8px">FORGOT PASSWORD?</button>
 </div>
</div>

<div id="dashboard" class="hidden">
 <div class="wrap">
  <header class="topbar">
   <div class="brand">CLINZY <span>NUMBERS</span></div>
   <div class="avatar" id="profileAvatar">C</div>
  </header>

  <section id="homePage" class="page active">
   <div class="hero">
    <p class="small">WELCOME BACK</p>
    <h2 id="greeting">CLINZY USER</h2>
    <p class="small">YOUR WALLET BALANCE</p>
    <div class="balance" id="walletBalance">₦0.00</div>
    <div class="row">
     <button onclick="showPage('depositPage')">＋ DEPOSIT</button>
     <button class="secondary" onclick="loadWallet()">↻ REFRESH</button>
    </div>
    <p id="walletStatus" class="status"></p>
   </div>
   <div class="grid">
    <div class="tile">📱<strong>SMS NUMBERS</strong><small class="muted">Buy a number</small></div>
    <div class="tile">💬<strong>OTP INBOX</strong><small class="muted">Receive messages</small></div>
   </div>
   <div class="card" style="margin-top:15px">
    <h3>NUMBER PROVIDERS</h3>
    <div class="provider">
     <h3>CLINZY BEREAL SMS</h3>
     <p class="small">Temporary OTP numbers from BeReal servers.</p>
     <button class="full" onclick="showPage('berealPage')">EXPLORE BEREAL</button>
    </div>
    <div class="provider sms">
     <h3>SMSPOOL RENTALS</h3>
     <p class="small">Private rental numbers and durations.</p>
     <button class="full" onclick="showPage('smsPage')">EXPLORE SMSPOOL</button>
    </div>
   </div>
  </section>

  <section id="depositPage" class="page">
   <h1>Deposit</h1>
   <div class="card">
    <h3>FUND YOUR WALLET</h3>
    <p class="muted">Minimum deposit ₦100.</p>
    <label>Amount in Naira</label>
    <input id="depositAmount" type="number" min="100" max="1000000" placeholder="Enter amount">
    <button id="depositButton" class="full">CONTINUE TO PAYMENT</button>
    <p id="depositStatus" class="status"></p>
   </div>
  </section>

  <section id="berealPage" class="page">
   <h1>BeReal SMS</h1>
   <p class="muted">Choose a server, country and service.</p>
   <div class="provider">
    <label>Server</label>
    <select id="berealServer"><option value="">Loading servers...</option></select>
    <label>Country</label>
    <select id="berealCountry" disabled><option value="">Choose server first</option></select>
    <label>Service</label>
    <select id="berealService" disabled><option value="">Choose country first</option></select>
    <p id="berealPrice" class="status"></p>
    <button id="berealBuy" class="full" disabled>BUY BEREAL NUMBER</button>
    <p id="berealStatus" class="status"></p>
    <div id="berealResult"></div>
   </div>
  </section>

  <section id="smsPage" class="page">
   <h1>SMSPool Rentals</h1>
   <p class="muted">Choose a rental product and duration.</p>
   <div class="provider sms">
    <label>Rental product</label>
    <select id="smsProduct"><option value="">Loading catalogue...</option></select>
    <label>Duration</label>
    <select id="smsDays" disabled>
     <option value="">Select duration</option>
     <option value="7">7 days</option>
     <option value="15">15 days</option>
     <option value="30">30 days</option>
     <option value="60">60 days</option>
     <option value="90">90 days</option>
    </select>
    <button id="smsCheck" class="full" disabled>CHECK STOCK AND PRICE</button>
    <div class="status-box">
     <p class="small">CUSTOMER PRICE</p>
     <div class="price" id="smsPrice">—</div>
     <p id="smsStock" class="status"></p>
    </div>
    <button id="smsBuy" class="full" disabled>BUY NUMBER</button>
    <p id="smsStatus" class="status"></p>
   </div>
  </section>

  <section id="numbersPage" class="page">
   <h1>My Numbers</h1>
   <button id="refreshNumbers" class="full">REFRESH NUMBERS</button>
   <p id="numbersStatus" class="status"></p>
   <div id="numbersList"></div>
  </section>

  <section id="inboxPage" class="page">
   <h1>OTP Inbox</h1>
   <p class="muted">Your incoming SMS messages.</p>
   <div id="inboxList"></div>
  </section>

  <section id="historyPage" class="page">
   <h1>Wallet History</h1>
   <button id="refreshHistory" class="full">REFRESH HISTORY</button>
   <div id="historyList" style="margin-top:15px"></div>
  </section>

  <section id="profilePage" class="page">
   <h1>My Account</h1>
   <div class="card">
    <div class="avatar" id="profileAvatarLarge">C</div>
    <h2 id="profileName">CLINZY USER</h2>
    <p id="profileEmail" class="muted"></p>
    <p id="healthStatus" class="status"></p>
    <button id="checkApi" class="full">CHECK CONNECTION</button>
    <button id="logout" class="full danger" style="margin-top:10px">SIGN OUT</button>
   </div>
   <div class="card">
    <h3>ACCOUNT & SUPPORT</h3>
    <p class="small">Support: smithclintonss03@gmail.com</p>
    <button class="full secondary" onclick="showPage('historyPage')">WALLET HISTORY</button>
   </div>
  </section>

  <section id="adminPage" class="page">
   <h1>Admin Tools</h1>
   <div class="card">
    <h3>BEREAL SUPPLIER BALANCE</h3>
    <button id="adminBeRealBalance" class="full">CHECK BEREAL BALANCE</button>
    <p id="adminStatus" class="status"></p>
   </div>
   <div class="card">
    <h3>SMSPOOL TEST PURCHASE</h3>
    <p class="small">Admin-only test purchase using supplier funds.</p>
    <label>Product</label>
    <select id="adminProduct"><option value="">Choose product</option></select>
    <button id="adminTestBuy" class="full">BUY 7-DAY TEST NUMBER</button>
    <p id="adminTestStatus" class="status"></p>
   </div>
  </section>
 </div>

 <nav class="nav" id="bottomNav">
  <button class="active" data-page="homePage"><span>⌂</span>HOME</button>
  <button data-page="berealPage"><span>✉</span>BEREAL</button>
  <button data-page="smsPage"><span>📱</span>SMSPOOL</button>
  <button data-page="numbersPage"><span>▣</span>NUMBERS</button>
  <button data-page="profilePage"><span>☻</span>ACCOUNT</button>
 </nav>
</div>

<footer>CLINZY NUMBERS © 2026</footer>

<script type="module">
import{initializeApp}from"https://www.gstatic.com/firebasejs/12.6.0/firebase-app.js";
import{getAuth,onAuthStateChanged,signInWithEmailAndPassword,createUserWithEmailAndPassword,sendPasswordResetEmail,signOut,updateProfile}from"https://www.gstatic.com/firebasejs/12.6.0/firebase-auth.js";

const firebaseConfig={
 apiKey:"AIzaSyB3fR6AZNcir7gFW1MotvgUo-_p-wp2feo",
 authDomain:"clinzy-numbers.firebaseapp.com",
 projectId:"clinzy-numbers",
 storageBucket:"clinzy-numbers.firebasestorage.app",
 messagingSenderId:"127262932286",
 appId:"1:127262932286:web:62002e9c93a577c857406f",
 measurementId:"G-1MN221Q0P1"
};
const API="https://clinzy-api.onrender.com";
const app=initializeApp(firebaseConfig),auth=getAuth(app);
const $=id=>document.getElementById(id);
let products=[],rentals=[],currentQuote=null,currentBerealService=null;
let purchaseBusy=false,otpTimer=null;
const otpBusy=new Set();

function msg(id,text){const el=$(id);if(el)el.textContent=text||""}
function money(n){return"₦"+Number(n||0).toLocaleString("en-NG",{minimumFractionDigits:2,maximumFractionDigits:2})}
function makeId(){return"clz_"+Date.now()+"_"+Math.random().toString(36).slice(2,12)}
function option(select,value,label){const o=document.createElement("option");o.value=String(value??"");o.textContent=String(label??value??"");select.appendChild(o);return o}
function safeText(v){return String(v??"")}
function showPage(id){
 document.querySelectorAll(".page").forEach(p=>p.classList.remove("active"));
 $(id)?.classList.add("active");
 document.querySelectorAll(".nav button").forEach(b=>b.classList.toggle("active",b.dataset.page===id));
 window.scrollTo(0,0);
 if(id==="numbersPage")loadMyNumbers();
 if(id==="historyPage")loadHistory();
 if(id==="inboxPage")loadMyNumbers();
}
document.querySelectorAll(".nav button").forEach(b=>b.addEventListener("click",()=>showPage(b.dataset.page)));

async function api(path,options={}){
 const user=auth.currentUser;
 if(!user)throw new Error("Please sign in first.");
 const token=await user.getIdToken();
 const response=await fetch(API+path,{
  ...options,
  headers:{"Content-Type":"application/json","Authorization":"Bearer "+token,...(options.headers||{})}
 });
 let data={};
 try{data=await response.json()}catch{throw new Error("The server returned an invalid response.")}
 if(!response.ok){
  const e=new Error(data.message||data.error||"Request failed.");
  e.data=data;e.status=response.status;throw e;
 }
 return data;
}
function body(data){return{method:"POST",body:JSON.stringify(data)}}

$("showRegisterButton").onclick=()=>{
 $("loginForm").classList.add("hidden");
 $("registerForm").classList.remove("hidden");
 $("showRegisterButton").classList.add("hidden");
 $("backToLoginButton").classList.remove("hidden");
 msg("authStatus","");
};
$("backToLoginButton").onclick=()=>{
 $("registerForm").classList.add("hidden");
 $("loginForm").classList.remove("hidden");
 $("showRegisterButton").classList.remove("hidden");
 $("backToLoginButton").classList.add("hidden");
 msg("authStatus","");
};
$("loginForm").onsubmit=async e=>{
 e.preventDefault();
 const button=$("loginForm").querySelector("button");
 button.disabled=true;msg("authStatus","Signing in...");
 try{
  await signInWithEmailAndPassword(auth,$("emailInput").value.trim(),$("passwordInput").value);
  msg("authStatus","");
 }catch(err){msg("authStatus",err.message)}
 finally{button.disabled=false}
};
$("registerForm").onsubmit=async e=>{
 e.preventDefault();
 const button=$("registerForm").querySelector("button");
 const username=$("usernameInput").value.trim();
 const email=$("registerEmail").value.trim();
 const password=$("registerPassword").value;
 button.disabled=true;msg("authStatus","Creating account...");
 try{
  const response=await fetch(API+"/v1/auth/register",{
   method:"POST",headers:{"Content-Type":"application/json"},
   body:JSON.stringify({username,email,password})
  });
  const data=await response.json();
  if(!response.ok)throw new Error(data.message||data.error||"Registration failed.");
  await signInWithEmailAndPassword(auth,email,password);
 }catch(err){msg("authStatus",err.message)}
 finally{button.disabled=false}
};
$("forgotPassword").onclick=async()=>{
 const email=$("emailInput").value.trim();
 if(!email){msg("authStatus","Enter your email address first.");return}
 try{await sendPasswordResetEmail(auth,email);msg("authStatus","Password reset email sent.")}
 catch(e){msg("authStatus",e.message)}
};
$("logout").onclick=()=>signOut(auth);

async function loadWallet(){
 try{
  const data=await api("/v1/wallet");
  $("walletBalance").textContent=money(data.balanceNaira);
  msg("walletStatus","Wallet balance updated.");
 }catch(e){msg("walletStatus","Could not load wallet: "+e.message)}
}
async function loadHistory(){
 const box=$("historyList");box.replaceChildren();
 try{
  const data=await api("/v1/wallet/transactions");
  const items=Array.isArray(data.transactions)?data.transactions:[];
  if(!items.length){box.textContent="No transactions yet.";return}
  items.forEach(item=>{
   const card=document.createElement("div");card.className="rental";
   const title=document.createElement("strong");title.textContent=safeText(item.type||"Wallet transaction");
   const amount=document.createElement("p");amount.textContent=money(Number(item.amountKobo||0)/100);
   const status=document.createElement("p");status.className="small";status.textContent="Status: "+safeText(item.status||"Recorded");
   card.append(title,amount,status);box.appendChild(card);
  });
 }catch(e){box.textContent="Could not load history: "+e.message}
}
$("refreshHistory").onclick=loadHistory;

$("depositButton").onclick=async()=>{
 const amount=Number($("depositAmount").value),button=$("depositButton");
 if(!Number.isSafeInteger(amount)||amount<100||amount>1000000){msg("depositStatus","Enter an amount between ₦100 and ₦1,000,000.");return}
 button.disabled=true;msg("depositStatus","Preparing secure payment...");
 try{
  const data=await api("/v1/payments/initialize",body({amountNaira:amount}));
  const url=data.authorizationUrl||data.paymentLink||data.link;
  if(!url)throw new Error("Payment link was not returned by the server.");
  window.location.href=url;
 }catch(e){msg("depositStatus","Payment initialization failed: "+e.message);button.disabled=false}
};
async function verifyPaymentReturn(){
 const params=new URLSearchParams(location.search);
 const reference=params.get("tx_ref")||params.get("reference");
 const transactionId=params.get("transaction_id");
 if(!reference&&!transactionId)return;
 if(!reference||!transactionId){msg("depositStatus","Payment reference missing. Contact support.");return}
 msg("walletStatus","Verifying your payment...");
 try{
  const data=await api("/v1/payments/verify/"+encodeURIComponent(reference)+"?transaction_id="+encodeURIComponent(transactionId));
  msg("walletStatus",data.status==="successful"?(data.credited?"Payment successful. Wallet credited.":"Payment already credited or awaiting confirmation."):"Payment status: "+safeText(data.status||"pending"));
  await loadWallet();await loadHistory();
 }catch(e){msg("walletStatus","Payment verification failed: "+e.message)}
 history.replaceState({},document.title,location.pathname);
}

/* BEREAL SERVER, COUNTRY AND SERVICE SELECTION */
function labelOf(item){
 if(typeof item==="string")return item;
 return item?.name||item?.title||item?.country_name||item?.country||item?.service_name||item?.service||item?.label||item?.code||item?.id||"Unknown";
}
function valueOf(item){
 if(typeof item==="string")return item;
 return item?.id??item?.code??item?.iso_code??item?.country_code??item?.service??item?.slug??item?.name??"";
}
async function loadBeRealServers(){
 const s=$("berealServer");s.disabled=true;s.innerHTML="";
 option(s,"","Loading servers...");
 try{
  const data=await api("/v1/rentals/bereal/servers");
  const items=Array.isArray(data.servers)?data.servers:[];
  s.innerHTML="";option(s,"","Choose a server");
  items.forEach((item,index)=>{
   const value=typeof item==="string"?item:(item.server??item.id??item.code??item.name??String.fromCharCode(97+index));
   const name=typeof item==="string"?"Server "+item.toUpperCase():(item.name||item.label||"Server "+String(value).toUpperCase());
   option(s,value,name);
  });
  s.disabled=!items.length;
  msg("berealStatus",items.length+" servers available.");
 }catch(e){s.innerHTML="";option(s,"","Servers unavailable");msg("berealStatus","Could not load BeReal servers: "+e.message)}
}
$("berealServer").onchange=async()=>{
 const server=$("berealServer").value,c=$("berealCountry"),s=$("berealService");
 c.innerHTML="";s.innerHTML="";c.disabled=true;s.disabled=true;
 option(c,"","Loading countries...");option(s,"","Choose a country first");
 $("berealBuy").disabled=true;currentBerealService=null;msg("berealPrice","");
 if(!server)return;
 if(server==="a"){
  c.innerHTML="";option(c,"all","All countries");c.disabled=false;
  await loadBeRealServices();
  return;
 }
 try{
  const data=await api("/v1/rentals/bereal/countries?server="+encodeURIComponent(server));
  const items=Array.isArray(data.countries)?data.countries:[];
  c.innerHTML="";option(c,"","Choose a country");
  items.forEach(item=>option(c,valueOf(item),labelOf(item)));
  c.disabled=!items.length;
  if(!items.length)msg("berealStatus","No countries available for this server.");
 }catch(e){c.innerHTML="";option(c,"","Countries unavailable");msg("berealStatus",e.message)}
};
$("berealCountry").onchange=loadBeRealServices;
async function loadBeRealServices(){
 const server=$("berealServer").value,country=$("berealCountry").value,s=$("berealService");
 s.innerHTML="";option(s,"","Loading services...");s.disabled=true;
 $("berealBuy").disabled=true;currentBerealService=null;msg("berealPrice","");
 if(!server)return;
 try{
  const data=await api("/v1/rentals/bereal/services?server="+encodeURIComponent(server)+"&country="+encodeURIComponent(country||"all"));
  const items=Array.isArray(data.services)?data.services:[];
  s.innerHTML="";option(s,"","Choose a service");
  items.forEach(item=>{
   const id=item.service||item.id;
   const price=item.customer_price_naira;
   const stock=item.stock;
   const suffix=price!=null?" · "+money(price):"";
   const stockText=stock!=null?" · Stock: "+stock:"";
   option(s,id,(item.name||id)+suffix+stockText);
  });
  s.disabled=!items.length;
  msg("berealStatus",items.length+" services available.");
  s._items=items;
 }catch(e){s.innerHTML="";option(s,"","Services unavailable");msg("berealStatus","Could not load services: "+e.message)}
}
$("berealService").onchange=()=>{
 const s=$("berealService"),item=(s._items||[]).find(x=>String(x.service||x.id)===s.value);
 currentBerealService=item||null;
 if(!item){$("berealBuy").disabled=true;msg("berealPrice","");return}
 const price=item.customer_price_naira;
 msg("berealPrice","Price: "+(price==null?"Unavailable":money(price))+" · Stock: "+(item.stock??"Not specified"));
 $("berealBuy").disabled=price==null||Number(item.stock)===0;
};
$("berealBuy").onclick=async()=>{
 if(purchaseBusy||!currentBerealService)return;
 const server=$("berealServer").value,country=$("berealCountry").value||"all",service=$("berealService").value;
 const button=$("berealBuy");purchaseBusy=true;button.disabled=true;button.textContent="PROCESSING...";
 msg("berealStatus","Submitting purchase. Please do not close this page.");
 try{
  const data=await api("/v1/rentals/bereal/purchase",body({server,country,service,operator:"any",idempotencyKey:makeId()}));
  if(data.phoneNumber){
   $("berealResult").innerHTML="";
   const box=document.createElement("div");box.className="status-box";
   const number=document.createElement("h2");number.textContent=data.phoneNumber;
   const status=document.createElement("p");status.textContent="Status: "+safeText(data.status);
   const copy=document.createElement("button");copy.textContent="COPY NUMBER";copy.onclick=()=>navigator.clipboard?.writeText(data.phoneNumber);
   box.append(number,status,copy);$("berealResult").appendChild(box);
   msg("berealStatus","Number purchased successfully. Charged "+money(data.chargedNaira)+".");
   await loadWallet();await loadMyNumbers();
  }else{
   msg("berealStatus",data.message||"Order submitted. Check My Numbers before trying again.");
  }
 }catch(e){msg("berealStatus",e.message)}
 finally{purchaseBusy=false;button.disabled=false;button.textContent="BUY BEREAL NUMBER"}
};

/* SMSPOOL RENTAL CATALOGUE AND PURCHASE */
async function loadCatalogue(){
 const s=$("smsProduct");s.disabled=true;s.innerHTML="";option(s,"","Loading catalogue...");
 try{
  const data=await api("/v1/rentals/catalogue");
  products=Array.isArray(data.products)?data.products:[];
  s.innerHTML="";option(s,"","Choose a product");
  products.forEach(p=>option(s,p.ID,p.tag||p.name||("Product "+p.ID)));
  s.disabled=!products.length;
  const admin=$("adminProduct");admin.innerHTML="";option(admin,"","Choose product");
  products.forEach(p=>option(admin,p.ID,p.tag||p.name||("Product "+p.ID)));
  msg("smsStatus",products.length+" rental products loaded.");
 }catch(e){s.innerHTML="";option(s,"","Catalogue unavailable");msg("smsStatus","Could not load catalogue: "+e.message)}
}
$("smsProduct").onchange=()=>{
 currentQuote=null;
 const p=products.find(x=>String(x.ID)===$("smsProduct").value);
 const d=$("smsDays");d.disabled=!p;d.value="";
 $("smsCheck").disabled=!p;$("smsBuy").disabled=true;
 $("smsPrice").textContent="—";msg("smsStock","");
};
$("smsDays").onchange=()=>{$("smsBuy").disabled=true;currentQuote=null};
$("smsCheck").onclick=async()=>{
 const productId=$("smsProduct").value,days=Number($("smsDays").value);
 if(!productId||!days)return;
 const b=$("smsCheck");b.disabled=true;msg("smsStatus","Checking live stock and price...");
 try{
  const data=await api("/v1/rentals/stock",body({productId,days}));
  currentQuote=data;
  $("smsPrice").textContent=money(data.pricing?.customerPriceNaira);
  msg("smsStock","Available stock: "+data.stock?.count+" · Quote valid for 5 minutes.");
  $("smsBuy").disabled=!data.quoteId||Number(data.stock?.count)<1;
  msg("smsStatus","Price confirmed. You can now purchase.");
 }catch(e){currentQuote=null;$("smsPrice").textContent="—";$("smsBuy").disabled=true;msg("smsStatus",e.message)}
 finally{b.disabled=false}
};
$("smsBuy").onclick=async()=>{
 if(!currentQuote?.quoteId||purchaseBusy)return;
 purchaseBusy=true;$("smsBuy").disabled=true;msg("smsStatus","Purchasing your number...");
 try{
  const data=await api("/v1/rentals/purchase",body({quoteId:currentQuote.quoteId,idempotencyKey:makeId()}));
  if(data.phoneNumber){
   msg("smsStatus","Number purchased: "+data.phoneNumber);
   await loadWallet();await loadMyNumbers();
  }else msg("smsStatus",data.message||"Purchase submitted. Check My Numbers.");
  currentQuote=null;
 }catch(e){msg("smsStatus",e.message)}
 finally{purchaseBusy=false;$("smsBuy").disabled=true}
};

/* CUSTOMER NUMBERS AND OTP INBOX */
function addText(parent,tag,text,className){
 const el=document.createElement(tag);el.textContent=text;if(className)el.className=className;parent.appendChild(el);return el;
}
async function loadMyNumbers(){
 msg("numbersStatus","Loading your numbers...");
 const box=$("numbersList");box.replaceChildren();
 try{
  const data=await api("/v1/rentals/mine");
  rentals=Array.isArray(data.rentals)?data.rentals:[];
  if(!rentals.length){msg("numbersStatus","No rented numbers found yet.");return}
  msg("numbersStatus",rentals.length+" number(s) found.");
  rentals.forEach(r=>{
   const card=document.createElement("div");card.className="rental";
   addText(card,"strong",r.phoneNumber||"Number unavailable");
   addText(card,"p","Provider: "+(r.provider||"—")+" · Status: "+(r.status||"—"),"small");
   if(r.id){
    const check=document.createElement("button");check.textContent="CHECK OTP";
    check.onclick=()=>loadMessages(r.id,check);
    card.appendChild(check);
    if(r.provider==="berealsms"&&r.status!=="refunded"){
     const cancel=document.createElement("button");cancel.textContent="CANCEL / REFUND";cancel.className="danger";
     cancel.onclick=()=>cancelRental(r.id,cancel);card.appendChild(cancel);
    }
   }
   box.appendChild(card);
  });
  startOtpPolling();
 }catch(e){msg("numbersStatus","Could not load numbers: "+e.message)}
}
async function loadMessages(id,button){
 if(otpBusy.has(id))return;
 otpBusy.add(id);
 if(button){button.disabled=true;button.textContent="CHECKING..."}
 try{
  const data=await api("/v1/rentals/"+encodeURIComponent(id)+"/messages");
  const box=$("inboxList");
  let group=[...box.children].find(x=>x.dataset.rental===id);
  if(!group){group=document.createElement("div");group.className="rental";group.dataset.rental=id;box.prepend(group)}
  group.replaceChildren();
  addText(group,"strong","Number: "+(data.phoneNumber||id));
  addText(group,"p","Status: "+(data.status||"Waiting"),"small");
  const messages=Array.isArray(data.messages)?data.messages:(Array.isArray(data.sms)?data.sms:[]);
  if(data.code)addText(group,"h2","OTP: "+data.code);
  if(data.message)addText(group,"p",data.message);
  if(!data.code&&!data.message&&!messages.length)addText(group,"p","No OTP received yet.","small");
  messages.forEach(m=>addText(group,"p",typeof m==="string"?m:JSON.stringify(m)));
 }catch(e){msg("numbersStatus","OTP check: "+e.message)}
 finally{otpBusy.delete(id);if(button){button.disabled=false;button.textContent="CHECK OTP"}}
}
async function cancelRental(id,button){
 if(!confirm("Cancel this BeReal number and request a refund?"))return;
 button.disabled=true;
 try{
  const data=await api("/v1/rentals/"+encodeURIComponent(id)+"/cancel",body({}));
  alert(data.message||"Cancellation request completed.");
  await loadWallet();await loadMyNumbers();
 }catch(e){alert(e.message)}
 finally{button.disabled=false}
}
function startOtpPolling(){
 if(otpTimer)clearInterval(otpTimer);
 otpTimer=setInterval(async()=>{
  if(!auth.currentUser)return;
  for(const r of rentals){
   if(r.id&&!["refunded","cancelled","canceled","expired","failed","completed"].includes(String(r.status||"").toLowerCase())){
    await loadMessages(r.id,null);
   }
  }
 },20000);
}
$("refreshNumbers").onclick=loadMyNumbers;

/* ADMIN TOOLS */
$("adminBeRealBalance").onclick=async()=>{
 const b=$("adminBeRealBalance");b.disabled=true;msg("adminStatus","Checking supplier balance...");
 try{
  const data=await api("/v1/admin/provider-test/berealsms");
  msg("adminStatus","BeReal supplier balance: "+JSON.stringify(data.balance));
 }catch(e){msg("adminStatus","Admin check failed: "+e.message)}
 finally{b.disabled=false}
};
$("adminTestBuy").onclick=async()=>{
 const productId=$("adminProduct").value,b=$("adminTestBuy");
 if(!productId){msg("adminTestStatus","Choose a product first.");return}
 b.disabled=true;msg("adminTestStatus","Submitting test purchase...");
 try{
  const data=await api("/v1/rentals/test-purchase",body({productId,days:7}));
  msg("adminTestStatus",data.message+" "+(data.phoneNumber||""));
  await loadMyNumbers();
 }catch(e){msg("adminTestStatus",e.message)}
 finally{b.disabled=false}
};

/* API HEALTH CHECK */
$("checkApi").onclick=async()=>{
 msg("healthStatus","Checking connection...");
 try{
  const response=await fetch(API+"/health");
  msg("healthStatus",response.ok?"CLINZY API is online.":"API responded with status "+response.status);
 }catch(e){msg("healthStatus","Could not reach API: "+e.message)}
};

/* ACCOUNT INITIALIZATION */
onAuthStateChanged(auth,async user=>{
 if(user){
  $("loginPanel").classList.add("hidden");
  $("dashboard").classList.remove("hidden");
  $("profileEmail").textContent=user.email||"";
  const name=user.displayName||user.email?.split("@")[0]||"CLINZY USER";
  $("greeting").textContent=name.toUpperCase();
  $("profileName").textContent=name;
  $("profileAvatar").textContent=name.charAt(0).toUpperCase();
  $("profileAvatarLarge").textContent=name.charAt(0).toUpperCase();
  await Promise.allSettled([
   loadWallet(),loadHistory(),loadCatalogue(),loadBeRealServers(),loadMyNumbers(),verifyPaymentReturn()
  ]);
 }else{
  if(otpTimer)clearInterval(otpTimer);
  otpTimer=null;rentals=[];otpBusy.clear();
  $("dashboard").classList.add("hidden");
  $("loginPanel").classList.remove("hidden");
 }
});
</script>
</body>
</html>
