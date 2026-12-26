<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#080d1b">
<title>CLINZY NUMBERS</title>
<style>
:root{--bg:#080d1b;--panel:#111a2d;--panel2:#16223a;--line:#24324c;--text:#f5f7ff;--muted:#91a0bb;--blue:#4388ff;--purple:#865bff;--green:#23c78b;--red:#ff536b}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font-family:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:13px}
button,input,select,textarea{font:inherit}button{cursor:pointer}button:disabled{opacity:.55;cursor:not-allowed}a{color:#83aaff;text-decoration:none}.hidden{display:none!important}
.app{max-width:1050px;margin:auto;padding:16px 16px 95px}.topbar{display:flex;align-items:center;justify-content:space-between;margin-bottom:18px}
.brand{display:flex;align-items:center;gap:9px;font-size:17px;font-weight:900;letter-spacing:.5px}.brand-mark{width:32px;height:32px;border-radius:11px;background:linear-gradient(135deg,var(--blue),var(--purple));display:grid;place-items:center;font-weight:900}
.top-actions{display:flex;gap:8px}.icon-btn{width:38px;height:38px;border:1px solid var(--line);border-radius:12px;background:var(--panel);color:white;display:grid;place-items:center}.icon-btn svg{width:19px;height:19px}
.page{display:none}.page.active{display:block}.heading{font-size:19px;font-weight:850;margin:5px 0}.subheading{color:var(--muted);font-size:11px;margin-bottom:17px;line-height:1.6}
.card{background:var(--panel);border:1px solid var(--line);border-radius:17px;padding:15px;margin-bottom:13px}.wallet{background:linear-gradient(120deg,#173d83,#46318c);border:0;position:relative;overflow:hidden}.wallet:after{content:"";position:absolute;width:170px;height:170px;border:30px solid #ffffff12;border-radius:50%;right:-55px;top:-75px;pointer-events:none}
.wallet-label{font-size:11px;color:#d7e4ff}.balance-row{display:flex;align-items:center;gap:9px;margin:9px 0 14px}.balance{font-size:29px;font-weight:900;letter-spacing:-1px}.bank-eye{width:38px;height:38px;display:grid;place-items:center;border:1px solid #ffffff35;background:#ffffff18;border-radius:11px;color:white;position:relative;z-index:1}.bank-eye svg{width:20px;height:20px}
.wallet-actions{display:flex;gap:8px;position:relative;z-index:1;flex-wrap:wrap}.btn{border:0;border-radius:11px;padding:11px 14px;font-weight:750}.btn-primary{background:linear-gradient(110deg,var(--blue),var(--purple));color:white}.btn-light{background:#ffffff20;color:white}.btn-dark{background:var(--panel2);color:white;border:1px solid var(--line)}.btn-danger{background:#492334;color:#ff9aaa}.btn-small{padding:8px 11px;font-size:11px}.full{width:100%}
.section-head{display:flex;justify-content:space-between;align-items:center;margin:18px 1px 10px}.section-head strong{font-size:13px}.section-head span{color:var(--muted);font-size:11px}
.platform-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
.platform-grid .service-card{display:flex;width:100%;min-width:0;min-height:78px;margin:0;padding:11px 10px;gap:9px;text-align:left;overflow:hidden}
.platform-grid .service-logo{width:36px;height:36px;min-width:36px;margin:0;border-radius:11px;font-size:18px}
.platform-grid .service-info{flex:1;min-width:0;overflow:hidden}
.platform-grid .service-info strong{font-size:12px;line-height:1.3;white-space:normal;overflow-wrap:anywhere;margin-bottom:4px}
.platform-grid .service-info small{display:block;font-size:9px;line-height:1.35;white-space:normal;overflow-wrap:anywhere}
.platform-grid .tag{flex:0 0 auto;font-size:9px;padding:5px 6px;white-space:nowrap}
.service-card{display:flex;align-items:center;gap:12px}.service-logo{width:42px;height:42px;border-radius:13px;display:grid;place-items:center;font-size:21px;flex-shrink:0}.service-info{flex:1;min-width:0}.service-info strong{display:block;font-size:13px;margin-bottom:4px}.service-info small{color:var(--muted);font-size:10px}.tag{font-size:9px;padding:5px 7px;border-radius:7px;background:#183d36;color:#5ce2ad}
.field{margin:12px 0}.field label{display:block;color:var(--muted);font-size:11px;margin-bottom:6px}.field input,.field select,.field textarea{width:100%;padding:12px;border:1px solid var(--line);border-radius:11px;background:#0b1324;color:white;outline:none}.field textarea{min-height:110px;resize:vertical}.field input:focus,.field select:focus,.field textarea:focus{border-color:var(--blue)}
.form-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}.notice{padding:11px;border-radius:10px;background:#192a43;color:#b9c9e6;font-size:11px;line-height:1.6;margin:10px 0}.list-item{display:flex;justify-content:space-between;align-items:center;padding:12px 0;border-bottom:1px solid var(--line);gap:10px}.list-item:last-child{border-bottom:0}.muted{color:var(--muted)}.small{font-size:10px}.price{font-weight:850;color:#83aaff}.empty{text-align:center;padding:30px 10px;color:var(--muted)}
.bottom-nav{position:fixed;bottom:0;left:0;right:0;background:#0d1526f5;border-top:1px solid var(--line);z-index:10;padding:8px 5px calc(8px + env(safe-area-inset-bottom))}.nav-inner{width:100%;max-width:600px;margin:auto;display:flex;justify-content:space-around}.nav-btn{border:0;background:transparent;color:var(--muted);font-size:10px;display:flex;flex-direction:column;align-items:center;gap:4px;min-width:55px}.nav-btn b{font-size:18px;font-weight:500}.nav-btn.active{color:#83aaff}
.toast{position:fixed;left:50%;bottom:82px;transform:translateX(-50%);background:#202d45;color:white;padding:11px 16px;border-radius:10px;z-index:150;max-width:90%;font-size:11px;box-shadow:0 5px 25px #0008}
.policy-copy{font-size:12px;line-height:1.85;color:#c0cbe0}.policy-copy h3{color:white;font-size:13px;margin:18px 0 5px}.profile-avatar{width:49px;height:49px;border-radius:16px;background:linear-gradient(135deg,#4388ff,#865bff);display:grid;place-items:center;font-size:22px;font-weight:900;flex-shrink:0}
#authScreen{min-height:100vh;max-width:none;margin:0;padding:35px 18px;display:flex;flex-direction:column;justify-content:center;align-items:center;position:relative;overflow:hidden;background:radial-gradient(ellipse at 15% 15%,#254d9b55,transparent 42%),radial-gradient(ellipse at 85% 80%,#7439c955,transparent 42%),linear-gradient(145deg,#070b17,#0c1429 55%,#090d1c)}
#authScreen:before,#authScreen:after{content:"";position:absolute;border-radius:50%;filter:blur(65px);pointer-events:none;opacity:.35}#authScreen:before{width:220px;height:220px;background:#347aff;top:-100px;left:-90px}#authScreen:after{width:240px;height:240px;background:#8c4cff;bottom:-120px;right:-100px}
.auth-wrap-inner{width:100%;max-width:410px;position:relative;z-index:1}.auth-logo{text-align:center;margin-bottom:24px}.auth-logo .brand{justify-content:center;font-size:22px}.auth-logo p{color:#a7b5d0;font-size:12px;letter-spacing:.3px}
.auth-card{background:linear-gradient(145deg,#17233bdc,#10192beF);border:1px solid #ffffff20;padding:22px;border-radius:23px;box-shadow:0 25px 80px #0008,inset 0 1px #ffffff0b;backdrop-filter:blur(18px)}.auth-title{font-size:21px;font-weight:850;margin:3px 0 6px}.auth-description{font-size:11px;color:var(--muted);margin:0 0 18px;line-height:1.6}
.auth-tabs{display:flex;background:#080f20;padding:4px;border-radius:12px;margin-bottom:19px}.auth-tabs button{flex:1;padding:11px;border:0;border-radius:9px;background:transparent;color:var(--muted);font-weight:700}.auth-tabs button.active{background:linear-gradient(110deg,#285fbd,#7045c8);color:white;box-shadow:0 4px 14px #0005}
.auth-card .field{margin:13px 0}.auth-card .field input{background:#0a1325;border-color:#2b3b59;border-radius:12px;padding:13px}.auth-card .field input:focus{border-color:#659bff;box-shadow:0 0 0 3px #4388ff20}.auth-card .btn{padding:13px;border-radius:12px;margin-top:8px}.auth-submit{box-shadow:0 8px 22px #4388ff35}
.auth-error,.auth-success{display:none;padding:11px 12px;margin:0 0 13px;border-radius:10px;font-size:11px;line-height:1.5}.auth-error{background:#421d2a;border:1px solid #ff536b77;color:#ff8d9d}.auth-success{background:#12372e;border:1px solid #23c78b77;color:#65e6b5}.auth-error.show,.auth-success.show{display:block}
.field-error{display:none;color:#ff7184;font-size:10px;margin-top:6px;line-height:1.4}.field-error.show{display:block}.input-invalid{border-color:#ff536b!important;box-shadow:0 0 0 2px #ff536b20!important}.input-valid{border-color:#23c78b!important}
.password-hint{font-size:10px;color:var(--muted);line-height:1.6;margin-top:7px}.strength-track{height:5px;background:#26334a;border-radius:9px;overflow:hidden;margin-top:8px}.strength-fill{height:100%;width:0;background:#ff536b;transition:.2s;border-radius:9px}.strength-label{font-size:10px;color:var(--muted);margin-top:5px}.auth-footer{font-size:10px;color:#8796b2;text-align:center;margin-top:18px;line-height:1.7}.modal{position:fixed;inset:0;background:#000b;z-index:100;display:none;align-items:center;justify-content:center;padding:18px}.modal.show{display:flex}.modal-card{background:#111a2d;border:1px solid var(--line);border-radius:17px;width:100%;max-width:500px;max-height:80vh;overflow:auto;padding:18px}.modal-head{display:flex;justify-content:space-between;align-items:center;margin-bottom:12px}.modal-head button{background:#26334a;color:white;border:0;border-radius:8px;padding:7px 11px}
.market-country{display:flex;align-items:center;gap:10px;padding:12px;border:1px solid var(--line);border-radius:12px;background:#0d172a;margin:9px 0;cursor:pointer}
.market-country-flag{font-size:23px;width:34px;text-align:center;flex-shrink:0}
.market-country-info{flex:1;min-width:0}.market-country-info strong{display:block}.market-country-info small{color:var(--muted);font-size:10px}
.market-country-price{font-weight:850;color:#8db4ff;white-space:nowrap;text-align:right}
.market-server{background:#0d172a;border:1px solid var(--line);border-radius:13px;padding:12px;margin:9px 0}
.market-server-row{display:flex;justify-content:space-between;align-items:center;gap:10px}
.market-live-dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:#23c78b;margin-right:5px}
@media(min-width:650px){.platform-grid{grid-template-columns:repeat(3,minmax(0,1fr))}.app{padding-top:24px}.balance{font-size:34px}}
@media(max-width:360px){.platform-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.app{padding-left:11px;padding-right:11px}.auth-card{padding:17px}.platform-grid .service-card{padding:9px 8px;gap:7px}.platform-grid .service-logo{width:32px;height:32px;min-width:32px}.platform-grid .service-info strong{font-size:11px}.platform-grid .tag{font-size:8px;padding:4px 5px}}
</style>
</head>
<body>

<div id="authScreen">
 <div class="auth-wrap-inner">
  <div class="auth-logo"><div class="brand"><span class="brand-mark">C</span> CLINZY NUMBERS</div><p>Your numbers. Your connections. Your control.</p></div>
  <div class="auth-card">
   <div class="auth-tabs" id="authTabs"><button id="loginTab" class="active" type="button" onclick="showAuth('login')">Sign in</button><button id="registerTab" type="button" onclick="showAuth('register')">Create account</button></div>
   <form id="loginForm">
    <div class="auth-title">Welcome back</div><p class="auth-description">Sign in to continue to your account.</p>
    <div id="loginError" class="auth-error" role="alert"></div><div id="loginSuccess" class="auth-success" role="status"></div>
    <div class="field"><label>Email address</label><input id="loginEmail" type="email" autocomplete="email" placeholder="Enter your email" required></div>
    <div class="field"><label>Password</label><input id="loginPassword" type="password" autocomplete="current-password" placeholder="Enter your password" required></div>
    <button class="btn btn-primary full auth-submit" id="loginSubmit">Sign in securely</button>
    <p class="small muted" style="text-align:center;margin-top:16px"><a href="#" onclick="resetPassword();return false">Forgot password?</a></p>
   </form>
   <form id="registerForm" class="hidden">
    <div class="auth-title">Create your account</div><p class="auth-description">Join CLINZY NUMBERS in a few simple steps.</p><div id="registerError" class="auth-error" role="alert"></div>
    <div class="form-grid"><div class="field"><label>First name</label><input id="firstName" required autocomplete="given-name" placeholder="First name"></div><div class="field"><label>Last name</label><input id="lastName" required autocomplete="family-name" placeholder="Last name"></div></div>
    <div class="field"><label>Email address</label><input id="registerEmail" type="email" required autocomplete="email" placeholder="Enter your email"></div>
    <div class="field"><label>Password</label><input id="registerPassword" type="password" required autocomplete="new-password" placeholder="Create a strong password"><div id="passwordError" class="field-error"></div><div class="strength-track"><div id="strengthFill" class="strength-fill"></div></div><div id="strengthLabel" class="strength-label">Password strength: not entered</div><div class="password-hint">At least 10 characters, one uppercase letter, one lowercase letter, one number and one symbol.</div></div>
    <div class="field"><label>Confirm password</label><input id="confirmPassword" type="password" required autocomplete="new-password" placeholder="Enter password again"><div id="confirmError" class="field-error"></div></div>
    <button class="btn btn-primary full auth-submit" id="registerSubmit">Create account</button>
    <p class="small muted" style="text-align:center;line-height:1.7;margin-top:13px">By creating an account, you agree to our <a href="#" onclick="showAuthPolicy('terms');return false">Terms</a> and <a href="#" onclick="showAuthPolicy('privacy');return false">Privacy Policy</a>.</p>
   </form>
  </div>
  <div class="auth-footer">CLINZY NUMBERS © 2026<br>Secure account access</div>
 </div>
</div>
<div id="authPolicyModal" class="modal"><div class="modal-card"><div class="modal-head"><strong id="authPolicyTitle">Policy</strong><button onclick="closeAuthPolicy()">Close</button></div><div id="authPolicyContent" class="policy-copy"></div></div></div>

<div id="mainApp" class="hidden">
 <div class="app">
  <header class="topbar"><div class="brand"><span class="brand-mark">C</span> CLINZY NUMBERS</div><div class="top-actions">
   <button class="icon-btn" aria-label="Notifications" onclick="go('notifications')">♧</button>
   <button class="icon-btn" aria-label="Profile" onclick="go('profile')">♙</button>
  </div></header>
  <section id="homePage" class="page active">
   <div class="heading"><span id="greetingText">Good day</span>, <span id="welcomeName">Customer</span> 👋</div>
   <div class="subheading">Welcome to CLINZY NUMBERS. Manage your account and rentals.</div>
   <div class="card wallet"><div class="wallet-label">Available wallet balance</div><div class="balance-row"><div class="balance" id="balanceText">₦0.00</div><button class="bank-eye" id="toggleBalance">◉</button></div><div class="wallet-actions"><button class="btn btn-light" onclick="go('deposit')">＋ Add funds</button><button class="btn btn-light" onclick="go('transactions')">Transactions ↗</button></div></div>
   <div class="section-head"><strong>AVAILABLE SERVICES</strong><span>SocioSMS live marketplace</span></div>
   <div class="platform-grid" id="homePlatforms"><div class="card empty">Loading services...</div></div>
   <div class="section-head"><strong>ACCOUNT</strong></div>
   <div class="card"><div class="list-item" onclick="go('numbers')"><span>My numbers</span><span>›</span></div><div class="list-item" onclick="go('inbox')"><span>OTP inbox</span><span>›</span></div><div class="list-item" onclick="go('transactions')"><span>Transaction history</span><span>›</span></div></div>
  </section>
  <section id="servicesPage" class="page"><div class="heading">Services</div><div class="subheading">Choose a service to see countries and live prices.</div><div class="platform-grid" id="servicesPlatforms"><div class="card empty">Loading services...</div></div></section>
  <section id="marketPage" class="page">
   <button class="btn btn-dark btn-small" onclick="go('services')">← Back to services</button>
   <div style="display:flex;align-items:center;gap:12px;margin:18px 0"><div id="marketServiceLogo" class="service-logo">S</div><div><div class="heading" id="marketServiceTitle">Choose a service</div><div class="small muted">SocioSMS live country prices</div></div></div>
   <div class="card"><div class="notice"><span class="market-live-dot"></span>Countries and prices load automatically. Availability can change before purchase.</div><div id="marketStatus" class="small muted">Select a service to load countries.</div></div>
   <div class="section-head"><strong>COUNTRIES & PRICES</strong><span id="marketCountryCount">0 countries</span></div>
   <div id="marketCountries"><div class="card empty">Choose a service to view available countries.</div></div>
   <div id="marketServers" class="hidden"><div class="section-head"><strong>AVAILABLE SERVERS</strong><span id="marketServerCount">0 servers</span></div><div id="marketServerList"></div></div>
   <div id="marketPurchaseResult"></div>
  </section>  <section id="depositPage" class="page"><div class="heading">Add funds</div><div class="subheading">Fund your CLINZY wallet.</div><div class="card"><div class="field"><label>Amount (₦)</label><input id="depositAmount" type="number" min="100" placeholder="Enter amount"></div><button class="btn btn-primary full" id="depositButton">Continue to payment</button><div class="notice">Your payment will be processed through the configured payment provider.</div></div></section>
  <section id="numbersPage" class="page"><div class="heading">My numbers</div><div class="subheading">Your active and previous rentals.</div><div class="card"><button class="btn btn-dark btn-small" onclick="loadNumbers()">↻ Refresh</button><div id="numbersList"></div></div></section>
  <section id="inboxPage" class="page"><div class="heading">OTP Inbox</div><div class="subheading">Check messages received on your rentals.</div><div class="card"><button class="btn btn-dark btn-small" onclick="loadNumbers()">↻ Refresh</button><div id="inboxList"></div></div></section>
  <section id="transactionsPage" class="page"><div class="heading">Transactions</div><div class="subheading">Your wallet activity.</div><div class="card"><button class="btn btn-dark btn-small" onclick="loadTransactions()">↻ Refresh</button><div id="transactionsList"></div></div></section>
  <section id="profilePage" class="page"><div class="heading">My Account</div><div class="subheading">Manage your account settings.</div><div class="card"><div style="display:flex;align-items:center;gap:13px;margin-bottom:15px"><div class="profile-avatar" id="profileAvatar">C</div><div><strong id="profileName">Customer</strong><div class="small muted" id="profileEmail"></div></div></div><div class="list-item"><span class="muted">First name</span><strong id="profileFirstName">—</strong></div><div class="list-item"><span class="muted">Last name</span><strong id="profileLastName">—</strong></div><div class="list-item"><span class="muted">Account status</span><strong style="color:#23c78b">Active</strong></div></div><div class="card"><button class="btn btn-danger full" id="logoutButton">Sign out</button></div></section>
  <section id="privacyPage" class="page"><div class="heading">Privacy Policy</div><div class="card policy-copy"><p>CLINZY NUMBERS uses account, wallet, transaction and rental information to provide its services, process requests, prevent fraud and provide support. Relevant information may be shared with payment and number suppliers when needed to fulfil a request. Contact support for privacy questions.</p></div><button class="btn btn-dark full" onclick="go('profile')">Back</button></section>
  <section id="termsPage" class="page"><div class="heading">Terms and Conditions</div><div class="card policy-copy"><p>Use CLINZY NUMBERS lawfully. You are responsible for your account credentials. Number availability and message delivery depend on external suppliers. Purchases are subject to supplier confirmation. Fraud, spam, impersonation and unlawful activity are prohibited.</p></div><button class="btn btn-dark full" onclick="go('profile')">Back</button></section>
  <section id="supportPage" class="page"><div class="heading">Help and Support</div><div class="card"><div class="field"><label>Your email</label><input id="supportEmail" type="email"></div><div class="field"><label>Subject</label><input id="supportSubject"></div><div class="field"><label>Message</label><textarea id="supportMessage"></textarea></div><button class="btn btn-primary full" id="supportSend">Prepare support email</button></div><button class="btn btn-dark full" onclick="go('profile')">Back</button></section>
  <section id="notificationsPage" class="page"><div class="heading">Notifications</div><div class="card"><div class="empty">No new notifications.</div></div></section>
 </div>
 <nav class="bottom-nav"><div class="nav-inner">
  <button class="nav-btn active" data-page="home" onclick="go('home')"><b>⌂</b>Home</button>
  <button class="nav-btn" data-page="services" onclick="go('services')"><b>▦</b>Services</button>
  <button class="nav-btn" data-page="numbers" onclick="go('numbers')"><b>▣</b>Numbers</button>
  <button class="nav-btn" data-page="inbox" onclick="go('inbox')"><b>✉</b>Inbox</button>
 </div></nav>
</div>
<div id="toast" class="toast hidden"></div>

<script type="module">
import {initializeApp} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {getAuth,onAuthStateChanged,signInWithEmailAndPassword,sendPasswordResetEmail,signOut} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {getFirestore,doc,getDoc} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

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
const app=initializeApp(firebaseConfig),auth=getAuth(app),db=getFirestore(app);
let currentUser=null,token=null,walletBalance=0,balanceVisible=true;
let myRentals=[],marketServices=[],marketCountries=[],marketServers=[];
let selectedService="",selectedCountry="",selectedServer="",purchaseBusy=false;
const $=id=>document.getElementById(id);
const money=n=>"₦"+Number(n||0).toLocaleString("en-NG",{minimumFractionDigits:2,maximumFractionDigits:2});
const getData=data=>data?.data??data?.result??data;
function toast(message){const el=$("toast");el.textContent=message;el.classList.remove("hidden");clearTimeout(window.toastTimer);window.toastTimer=setTimeout(()=>el.classList.add("hidden"),3500);}
function setLoading(button,loading,label){button.disabled=loading;button.textContent=loading?"Please wait...":label;}
function escapeHtml(value){return String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function makeIdempotencyKey(){return "sociosms_"+Date.now().toString(36)+"_"+crypto.randomUUID().replace(/-/g,"");}
async function api(path,options={}){
 if(!token)throw new Error("Please log in again.");
 const response=await fetch(API+path,{...options,headers:{"Content-Type":"application/json",Authorization:"Bearer "+token,...(options.headers||{})}});
 const data=await response.json().catch(()=>({}));
 if(!response.ok)throw new Error(data.message||data.error||data.details?.message||"Request failed ("+response.status+")");
 return data;
}

/* AUTH */
window.showAuth=mode=>{
 const login=mode==="login";
 $("loginForm").classList.toggle("hidden",!login);
 $("registerForm").classList.toggle("hidden",login);
 $("loginTab").classList.toggle("active",login);
 $("registerTab").classList.toggle("active",!login);
 $("loginError").classList.remove("show");
 $("registerError").classList.remove("show");
};
window.showAuthPolicy=page=>{go(page);};
window.closeAuthPolicy=()=>go("home");
window.resetPassword=async()=>{
 const email=$("loginEmail").value.trim();
 if(!email)return toast("Enter your email address first.");
 try{await sendPasswordResetEmail(auth,email);toast("Password reset email sent.");}
 catch(e){toast(e.message);}
};
$("loginForm").addEventListener("submit",async e=>{
 e.preventDefault();
 const b=$("loginSubmit");setLoading(b,true,"Signing in...");
 try{await signInWithEmailAndPassword(auth,$("loginEmail").value.trim(),$("loginPassword").value);}
 catch(err){$("loginError").textContent=err.message;$("loginError").classList.add("show");}
 finally{setLoading(b,false,"Sign in securely");}
});
$("registerForm").addEventListener("submit",async e=>{
 e.preventDefault();
 const firstName=$("firstName").value.trim(),lastName=$("lastName").value.trim(),email=$("registerEmail").value.trim(),password=$("registerPassword").value,confirm=$("confirmPassword").value;
 if(password.length<10||password!==confirm){$("registerError").textContent="Use at least 10 characters and make sure both passwords match.";$("registerError").classList.add("show");return;}
 const b=$("registerSubmit");setLoading(b,true,"Creating account...");
 try{
  const response=await fetch(API+"/v1/auth/register",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({firstName,lastName,email,password})});
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(data.message||data.error||"Registration failed.");
  await signInWithEmailAndPassword(auth,email,password);
 }catch(err){$("registerError").textContent=err.message;$("registerError").classList.add("show");}
 finally{setLoading(b,false,"Create account");}
});

/* NAVIGATION */
window.go=page=>{
 document.querySelectorAll(".page").forEach(p=>p.classList.remove("active"));
 const section=$(page+"Page");if(section)section.classList.add("active");
 document.querySelectorAll(".nav-btn").forEach(b=>b.classList.toggle("active",b.dataset.page===page));
 if(page==="numbers"||page==="inbox")loadNumbers();
 if(page==="transactions")loadTransactions();
 window.scrollTo({top:0,behavior:"smooth"});
};

/* AUTH STATE */
onAuthStateChanged(auth,async user=>{
 currentUser=user;
 if(user){
  token=await user.getIdToken();
  $("authScreen").classList.add("hidden");$("mainApp").classList.remove("hidden");
  await loadCustomerProfile(user);await loadWallet();await loadServices();
 }else{
  token=null;$("mainApp").classList.add("hidden");$("authScreen").classList.remove("hidden");
 }
});
$("logoutButton").onclick=()=>signOut(auth);

async function loadCustomerProfile(user){
 let profile={};
 try{const snap=await getDoc(doc(db,"users",user.uid));if(snap.exists())profile=snap.data();}catch(e){console.warn(e);}
 const first=String(profile.firstName||"").trim(),last=String(profile.lastName||"").trim();
 const full=[first,last].filter(Boolean).join(" ")||user.displayName||"Customer";
 $("welcomeName").textContent=first||full.split(" ")[0];
 $("profileName").textContent=full;$("profileEmail").textContent=user.email||"";
 $("profileFirstName").textContent=first||"Not provided";$("profileLastName").textContent=last||"Not provided";
 $("profileAvatar").textContent=(first||full||"C").charAt(0).toUpperCase();$("supportEmail").value=user.email||"";
}
async function loadWallet(){
 try{
  const d=getData(await api("/v1/wallet"));
  let amount=d.balanceNaira??d.balance??d.availableBalanceNaira??d.wallet?.balanceNaira;
  if(amount==null&&d.balanceKobo!=null)amount=Number(d.balanceKobo)/100;
  if(amount==null&&d.wallet?.balanceKobo!=null)amount=Number(d.wallet.balanceKobo)/100;
  if(amount==null)throw new Error("Wallet balance was not returned.");
  walletBalance=Number(amount);updateBalance();
 }catch(e){$("balanceText").textContent="Unavailable";toast("Wallet balance could not be verified.");}
}
function updateBalance(){$("balanceText").textContent=balanceVisible?money(walletBalance):"₦••••••";}
$("toggleBalance").onclick=()=>{balanceVisible=!balanceVisible;updateBalance();};/* SOCIOSMS SERVICES */
function listFrom(data,key){
 const d=getData(data);
 if(Array.isArray(d))return d;
 for(const k of [key,"items","data","services","countries","servers","rentals","messages"])
  if(Array.isArray(d?.[k]))return d[k];
 return [];
}
function serviceName(s){return String(s.name||s.service_name||s.id||s.service||"Service");}
function serviceId(s){return String(s.id||s.service||s.service_id||s.slug||"");}
function serviceLogo(s){
 if(s.logo||s.logo_png||s.logo_url)return `<img src="${escapeHtml(s.logo||s.logo_png||s.logo_url)}" style="width:100%;height:100%;object-fit:contain;border-radius:10px" onerror="this.style.display='none'">`;
 return escapeHtml(serviceName(s).charAt(0).toUpperCase());
}
function renderServices(){
 const html=marketServices.map(s=>{
  const id=serviceId(s),name=serviceName(s);
  return `<button class="card service-card" type="button" data-service="${escapeHtml(id)}">
   <span class="service-logo" style="background:#1b2b49;color:white">${serviceLogo(s)}</span>
   <span class="service-info"><strong>${escapeHtml(name)}</strong><small>View countries and live prices</small></span>
   <span class="tag">Live</span>
  </button>`;
 }).join("")||'<div class="card empty">No services returned by SocioSMS.</div>';
 ["homePlatforms","servicesPlatforms"].forEach(id=>{
  const el=$(id);if(!el)return;el.innerHTML=html;
  el.querySelectorAll("[data-service]").forEach(btn=>btn.onclick=()=>openService(btn.dataset.service));
 });
}
async function loadServices(){
 $("homePlatforms").innerHTML='<div class="card empty">Loading SocioSMS services...</div>';
 $("servicesPlatforms").innerHTML='<div class="card empty">Loading SocioSMS services...</div>';
 try{
  const data=await api("/v1/rentals/sociosms/services");
  marketServices=listFrom(data,"services");
  renderServices();
 }catch(e){
  $("homePlatforms").innerHTML='<div class="card empty">'+escapeHtml(e.message)+'</div>';
  $("servicesPlatforms").innerHTML='<div class="card empty">'+escapeHtml(e.message)+'</div>';
 }
}

/* COUNTRIES AND PRICES */
function countryCode(c){return String(c.country_code||c.code||c.iso2||c.country||c.id||"");}
function countryName(c){return String(c.country_name||c.name||c.country||countryCode(c));}
function flagEmoji(code){
 const cc=String(code||"").trim().toUpperCase();
 if(!/^[A-Z]{2}$/.test(cc))return "🏳️";
 return String.fromCodePoint(...[...cc].map(ch=>127397+ch.charCodeAt(0)));
}
function countryFlag(c){
 const flag=String(c.flag||"").trim();
 if(flag&&flag!=="🌎"&&flag!=="🌐")return flag;
 const code=countryCode(c);
 return flagEmoji(code);
}
function customerPrice(c){
 const n=Number(c.customer_price_ngn??c.customerPriceNaira??c.price_ngn??c.price??0);
 return Number.isFinite(n)?n:0;
}
function openService(id){
 const service=marketServices.find(s=>serviceId(s)===id);
 if(!service)return toast("Service not found. Refresh the service list.");
 selectedService=id;selectedCountry="";selectedServer="";
 $("marketServiceTitle").textContent=serviceName(service);
 $("marketServiceLogo").textContent=serviceName(service).charAt(0).toUpperCase();
 $("marketCountries").innerHTML='<div class="card empty">Loading countries and prices...</div>';
 $("marketServers").classList.add("hidden");
 $("marketPurchaseResult").innerHTML="";
 $("marketStatus").textContent="Loading countries for "+serviceName(service)+"...";
 go("market");
 loadCountries(id);
}
async function loadCountries(service){
 try{
  const data=await api("/v1/rentals/sociosms/countries?service="+encodeURIComponent(service));
  marketCountries=listFrom(data,"countries");
  marketCountries.sort((a,b)=>countryName(a).localeCompare(countryName(b)));
  $("marketCountryCount").textContent=marketCountries.length+" countries";
  $("marketStatus").textContent=marketCountries.length+" countries returned. Select a country to view available servers.";
  if(!marketCountries.length){
   $("marketCountries").innerHTML='<div class="card empty">No countries are currently available for this service.</div>';return;
  }
  $("marketCountries").innerHTML=marketCountries.map((c,i)=>{
   const code=countryCode(c),name=countryName(c),price=customerPrice(c),stock=Number(c.stock??c.server_count??0);
   return `<div class="market-country" data-country-index="${i}">
    <span class="market-country-flag">${escapeHtml(countryFlag(c))}</span>
    <span class="market-country-info"><strong>${escapeHtml(name)}</strong><small>${escapeHtml(code)} · ${stock>0?stock+" available":"Check servers"}</small></span>
    <span class="market-country-price">${price>0?money(price):"View prices"}<small style="display:block;color:var(--muted);font-size:9px">Tap to view</small></span>
   </div>`;
  }).join("");
  $("marketCountries").querySelectorAll("[data-country-index]").forEach(el=>{
   el.onclick=()=>openCountry(marketCountries[Number(el.dataset.countryIndex)]);
  });
 }catch(e){
  $("marketCountries").innerHTML='<div class="card empty">'+escapeHtml(e.message)+'</div>';
  $("marketStatus").textContent="Could not load countries.";
 }
}
async function openCountry(country){
 selectedCountry=countryCode(country);selectedServer="";
 $("marketServers").classList.remove("hidden");
 $("marketServerList").innerHTML='<div class="card empty">Loading live prices and servers...</div>';
 $("marketServerCount").textContent="Loading";
 $("marketPurchaseResult").innerHTML="";
 $("marketStatus").textContent="Checking "+countryName(country)+" prices...";
 try{
  const url="/v1/rentals/sociosms/prices?service="+encodeURIComponent(selectedService)+"&country="+encodeURIComponent(selectedCountry);
  const data=await api(url);
  marketServers=listFrom(data,"servers");
  $("marketServerCount").textContent=marketServers.length+" servers";
  if(!marketServers.length){
   $("marketServerList").innerHTML='<div class="card empty">No servers or prices available for this country.</div>';return;
  }
  $("marketServerList").innerHTML=marketServers.map((s,i)=>{
   const price=Number(s.customer_price_ngn??s.price_ngn??s.price??0);
   const stock=Number(s.stock??0);
   const server=String(s.server||s.server_name||("Server "+(i+1)));
   return `<div class="market-server">
    <div class="market-server-row">
     <div><strong>${escapeHtml(s.server_name||server)}</strong><div class="small muted">${stock>0?stock+" numbers reported":"Stock not confirmed"} · ${escapeHtml(countryName(country))}</div></div>
     <div style="text-align:right"><div class="market-offer-price">${money(price)}</div><div class="small muted">NGN</div></div>
    </div>
    <button class="btn btn-primary full" style="margin-top:11px" data-buy-server="${i}" ${price<=0?"disabled":""}>Buy number · ${money(price)}</button>
   </div>`;
  }).join("");
  $("marketServerList").querySelectorAll("[data-buy-server]").forEach(btn=>{
   btn.onclick=()=>purchaseNumber(Number(btn.dataset.buyServer),btn);
  });
  $("marketStatus").textContent="Live prices loaded. Confirm the price before purchasing.";
 }catch(e){
  $("marketServerList").innerHTML='<div class="card empty">'+escapeHtml(e.message)+'</div>';
  $("marketStatus").textContent="Could not load prices.";
 }
}

/* PURCHASE SAFETY */
async function purchaseNumber(index,button){
 const server=marketServers[index];
 if(!server)return toast("This server is no longer available. Refresh prices.");
 if(purchaseBusy)return toast("A purchase is already processing.");
 const price=Number(server.customer_price_ngn??server.price_ngn??server.price??0);
 const serverCode=String(server.server||server.server_name||"");
 if(!price||price<=0||!serverCode)return toast("Invalid server price or server ID.");
 if(!confirm("Buy this number for "+money(price)+"?\n\nService: "+selectedService+"\nCountry: "+selectedCountry+"\nServer: "+serverCode+"\n\nContinue?"))return;
 purchaseBusy=true;button.disabled=true;button.textContent="Purchasing...";
 try{
  const result=await api("/v1/rentals/sociosms/purchase",{
   method:"POST",
   body:JSON.stringify({
    service:selectedService,
    country:selectedCountry,
    server:serverCode,
    idempotencyKey:makeIdempotencyKey(),
    maxPriceNgn:price
   })
  });
  const r=getData(result)||{};
  const status=String(r.status||"").toLowerCase();
  if(result.charged===false||r.charged===false){
   toast(r.message||"The supplier did not confirm a number. Your wallet was not charged.");
   return;
  }
  if(status==="pending_review"||r.pendingReview===true){
   $("marketPurchaseResult").innerHTML='<div class="card notice">Your purchase is pending supplier review. Do not buy again while this order is being checked. Order: '+escapeHtml(r.orderId||r.rentalId||"Pending")+'</div>';
   toast("Order pending review. Please do not repeat the purchase.");
   return;
  }
  const phone=r.phoneNumber||r.phone_number||r.phone||"";
  const rentalId=r.rentalId||r.rental_id||r.id||"";
  if(!phone||!rentalId){
   toast("Supplier response did not include a confirmed number. Check My Numbers before trying again.");
   return;
  }
  $("marketPurchaseResult").innerHTML=`
   <div class="card">
    <div class="small muted">PURCHASE CONFIRMED · SOCIOSMS</div>
    <div class="heading">${escapeHtml(phone)}</div>
    <div class="small muted">Rental ID: ${escapeHtml(rentalId)}</div>
    <div class="small muted" style="margin-top:5px">Charged: ${money(r.chargedNaira??price)}</div>
    <div style="display:flex;gap:8px;margin-top:12px">
     <button class="btn btn-dark btn-small" id="copyPurchasedNumber">Copy number</button>
     <button class="btn btn-primary btn-small" id="checkPurchasedOtp">Check OTP</button>
    </div>
   </div>`;
  $("copyPurchasedNumber").onclick=async()=>{
   try{await navigator.clipboard.writeText(phone);toast("Number copied.");}
   catch(e){toast("Copy failed. Please copy the number manually.");}
  };
  $("checkPurchasedOtp").onclick=()=>getMessages(rentalId);
  toast("Number purchase confirmed.");
  await loadWallet();await loadNumbers();
 }catch(e){
  toast(e.message);
  button.disabled=false;button.textContent="Buy number";
 }finally{
  purchaseBusy=false;
 }
}

/* WALLET DEPOSIT */
$("depositButton").onclick=async()=>{
 const amount=Number($("depositAmount").value);
 if(!Number.isFinite(amount)||amount<100)return toast("Enter an amount of at least ₦100.");
 const b=$("depositButton");setLoading(b,true,"Connecting...");
 try{
  const result=getData(await api("/v1/payments/initialize",{method:"POST",body:JSON.stringify({amount})}));
  const url=result.authorization_url||result.authorizationUrl||result.payment_url||result.url;
  if(!url)throw new Error("Payment link was not returned by the server.");
  window.location.href=url;
 }catch(e){toast(e.message);}
 finally{setLoading(b,false,"Continue to payment");}
};

/* TRANSACTIONS */
function formatDate(value){
 if(!value)return "Date unavailable";
 const d=value._seconds?new Date(value._seconds*1000):new Date(value);
 return isNaN(d.getTime())?"Date unavailable":d.toLocaleString();
}
async function loadTransactions(){
 const box=$("transactionsList");box.innerHTML='<div class="empty">Loading transactions...</div>';
 try{
  const data=getData(await api("/v1/wallet/transactions"));
  const items=Array.isArray(data)?data:(data.transactions||data.items||[]);
  if(!items.length){box.innerHTML='<div class="empty">No transactions yet.</div>';return;}
  box.innerHTML=items.map(x=>`<div class="list-item"><div><strong>${escapeHtml(x.description||x.type||"Wallet transaction")}</strong><div class="small muted">${formatDate(x.createdAt||x.created_at)}</div></div><strong class="price">${money(x.amount??(Number(x.amountKobo||0)/100))}</strong></div>`).join("");
 }catch(e){box.innerHTML='<div class="empty">'+escapeHtml(e.message)+'</div>';}
}
window.loadTransactions=loadTransactions;

/* MY NUMBERS AND OTP */
async function loadNumbers(){
 const numbers=$("numbersList"),inbox=$("inboxList");
 if(numbers)numbers.innerHTML='<div class="empty">Loading numbers...</div>';
 if(inbox)inbox.innerHTML='<div class="empty">Loading inbox...</div>';
 try{
  const data=getData(await api("/v1/rentals/mine"));
  myRentals=Array.isArray(data)?data:(data.rentals||data.items||[]);
  const makeRentalRow=r=>{
   const id=r.id||r.rentalId||r.rental_id||"";
   const phone=r.phoneNumber||r.phone_number||r.number||r.phone||"Rental";
   const service=r.serviceName||r.service_name||r.service||"Rental";
   return `<div class="list-item"><div><strong>${escapeHtml(phone)}</strong><div class="small muted">${escapeHtml(service)} · ${escapeHtml(r.status||"")}</div></div><button class="btn btn-primary btn-small" onclick="getMessages('${escapeHtml(id)}')">Check OTP</button></div>`;
  };
  if(numbers)numbers.innerHTML=myRentals.length?myRentals.map(makeRentalRow).join(""):'<div class="empty">No rentals found.</div>';
  if(inbox)inbox.innerHTML=myRentals.length?myRentals.map(makeRentalRow).join(""):'<div class="empty">No active rentals to check.</div>';
 }catch(e){
  if(numbers)numbers.innerHTML='<div class="empty">'+escapeHtml(e.message)+'</div>';
  if(inbox)inbox.innerHTML='<div class="empty">'+escapeHtml(e.message)+'</div>';
 }
}
window.loadNumbers=loadNumbers;
window.getMessages=async id=>{
 if(!id)return toast("Rental ID is missing.");
 try{
  const data=getData(await api("/v1/rentals/"+encodeURIComponent(id)+"/messages"));
  const messages=Array.isArray(data)?data:(data.messages||data.items||[]);
  if(data.code||data.sms||data.message){
   alert(["Phone: "+(data.phoneNumber||""),"Status: "+(data.status||""),"OTP: "+(data.code||"No code yet"),"Message: "+(data.sms||data.message||"No message yet")].join("\n\n"));return;
  }
  if(!messages.length)return toast("No messages received yet.");
  alert(messages.map(m=>m.message||m.text||m.otp||JSON.stringify(m)).join("\n\n"));
 }catch(e){toast(e.message);}
};

/* SUPPORT EMAIL */
$("supportSend").onclick=()=>{
 const email=$("supportEmail").value.trim(),subject=$("supportSubject").value.trim(),message=$("supportMessage").value.trim();
 if(!email||!subject||!message)return toast("Complete all support fields.");
 const body="Account email: "+email+"\n\n"+message;
 window.location.href="mailto:?subject="+encodeURIComponent(subject)+"&body="+encodeURIComponent(body);
};
</script>
</body>
</html>
