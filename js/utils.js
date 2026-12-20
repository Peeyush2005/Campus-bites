// ============================================================
//  CampusBites — js/utils.js
//  Shared utility functions used across all modules
// ============================================================

// ─── ID & Sanitization Helpers ────────────────────────────────
function generateId(prefix = "ID") {
  const now   = new Date();
  const date  = now.toISOString().slice(0,10).replace(/-/g,"");
  const rand  = Math.floor(Math.random() * 9000) + 1000;
  return `${prefix}-${date}-${rand}`;
}

function generateInvoiceId(orderId) {
  const date = new Date().toISOString().slice(0,10).replace(/-/g,"");
  return `INV-${date}-${orderId}`;
}

function escapeHTML(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// ─── Date & Time Helpers ───────────────────────────────────────
function formatDate(isoString) {
  if (!isoString) return "—";
  const d = new Date(isoString);
  return d.toLocaleDateString("en-IN", { day:"2-digit", month:"short", year:"numeric" });
}

function formatDateTime(isoString) {
  if (!isoString) return "—";
  const d = new Date(isoString);
  return d.toLocaleString("en-IN", {
    day:"2-digit", month:"short", year:"numeric",
    hour:"2-digit", minute:"2-digit", hour12:true
  });
}

function formatRelativeTime(isoString) {
  if (!isoString) return "just now";
  const diff = Date.now() - new Date(isoString).getTime();
  const secs  = Math.floor(diff / 1000);
  const mins  = Math.floor(secs  / 60);
  const hours = Math.floor(mins  / 60);
  const days  = Math.floor(hours / 24);
  if (secs  < 60)  return "just now";
  if (mins  < 60)  return `${mins}m ago`;
  if (hours < 24)  return `${hours}h ago`;
  return `${days}d ago`;
}

function formatCountdown(targetIso) {
  const remaining = new Date(targetIso).getTime() - Date.now();
  if (remaining <= 0) return "00:00";
  const mins = Math.floor(remaining / 60000);
  const secs = Math.floor((remaining % 60000) / 1000);
  return `${String(mins).padStart(2,"0")}:${String(secs).padStart(2,"0")}`;
}

// ─── Currency Helpers ──────────────────────────────────────────
function formatCurrency(amount) {
  return `₹${Number(amount).toLocaleString("en-IN")}`;
}

function toPaise(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

function formatPaise(paise) {
  const p = Number(paise);
  if (!Number.isFinite(p)) return "₹0";
  const rupees = p / 100;
  const isWhole = p % 100 === 0;
  return `₹${rupees.toLocaleString("en-IN", {
    minimumFractionDigits: isWhole ? 0 : 2,
    maximumFractionDigits: 2
  })}`;
}

function formatPrice(amount) {
  return formatPaise(toPaise(amount));
}

// ─── Menu Schedule & Category Helpers ──────────────────────────
function _parseHHMMToMinutes(hhmm) {
  if (typeof hhmm !== "string") return null;
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm.trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function getIstMinutesOfDay(nowDate = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).formatToParts(nowDate);
  const hh = Number(parts.find((p) => p.type === "hour")?.value || 0) % 24;
  const mm = Number(parts.find((p) => p.type === "minute")?.value || 0);
  return hh * 60 + mm;
}

function isMenuItemWithinSchedule(item, nowDate = new Date()) {
  const sched = item?.schedule;
  if (!sched || sched.enabled !== true) return true;
  const startMin = _parseHHMMToMinutes(sched.startTime);
  const endMin = _parseHHMMToMinutes(sched.endTime);
  if (startMin === null || endMin === null) return true;
  const nowMin = getIstMinutesOfDay(nowDate);
  if (startMin < endMin) {
    return nowMin >= startMin && nowMin <= endMin;
  }
  return nowMin >= startMin || nowMin <= endMin;
}

function formatScheduleWindow(schedule) {
  if (!schedule || schedule.enabled !== true || !schedule.startTime || !schedule.endTime) {
    return "";
  }
  return `${schedule.startTime}–${schedule.endTime} IST`;
}

function normalizeCategories(rawCategories) {
  if (!Array.isArray(rawCategories)) return [];
  return rawCategories
    .map((c, idx) => {
      if (typeof c === "string") {
        const name = c.trim();
        return name ? { id: `cat_${idx + 1}`, name } : null;
      }
      if (c && typeof c === "object" && typeof c.name === "string" && c.name.trim()) {
        return {
          id: typeof c.id === "string" && c.id.trim() ? c.id.trim() : `cat_${idx + 1}`,
          name: c.name.trim()
        };
      }
      return null;
    })
    .filter(Boolean);
}

function formatBaseQty(qtyBase, baseUnit) {
  const n = Number(qtyBase || 0);
  if (baseUnit === "g" && n >= 1000) {
    const kg = n / 1000;
    const kgStr = Number.isInteger(kg) ? String(kg) : kg.toFixed(3).replace(/\.?0+$/, "");
    return `${kgStr} kg (${n} g)`;
  }
  if (baseUnit === "ml" && n >= 1000) {
    const l = n / 1000;
    const lStr = Number.isInteger(l) ? String(l) : l.toFixed(3).replace(/\.?0+$/, "");
    return `${lStr} L (${n} ml)`;
  }
  return `${n} ${baseUnit || ""}`.trim();
}



// ─── Toast Notification ────────────────────────────────────────
let _toastContainer = null;

function getToastContainer() {
  if (!_toastContainer) {
    _toastContainer = document.getElementById("toast-container");
    if (!_toastContainer) {
      _toastContainer = document.createElement("div");
      _toastContainer.id = "toast-container";
      _toastContainer.style.cssText = `
        position:fixed; bottom:24px; right:24px; z-index:9999;
        display:flex; flex-direction:column-reverse; gap:10px;
        pointer-events:none;
      `;
      document.body.appendChild(_toastContainer);
    }
  }
  return _toastContainer;
}

function showToast(message, type = "info", duration = 3500) {
  const icons = { success:"✅", error:"❌", warning:"⚠️", info:"ℹ️" };
  const colors = {
    success: "#065F46",
    error:   "#7F1D1D",
    warning: "#78350F",
    info:    "#1E3A5F"
  };
  const bg = {
    success: "#ECFDF5",
    error:   "#FEF2F2",
    warning: "#FFFBEB",
    info:    "#EFF6FF"
  };

  const toast = document.createElement("div");
  toast.style.cssText = `
    display:flex; align-items:center; gap:10px;
    padding:12px 18px; border-radius:10px;
    background:${bg[type]}; color:${colors[type]};
    border-left:4px solid ${colors[type]};
    box-shadow:0 4px 16px rgba(0,0,0,.15);
    font-family:Poppins,Inter,sans-serif; font-size:14px; font-weight:500;
    min-width:280px; max-width:360px;
    pointer-events:all; cursor:pointer;
    animation: toastIn .3s ease;
    opacity:1; transition:opacity .3s ease;
  `;
  toast.innerHTML = `<span style="font-size:18px">${icons[type]}</span><span>${message}</span>`;
  toast.addEventListener("click", () => removeToast(toast));

  // Inject keyframes if not already present
  if (!document.getElementById("toast-style")) {
    const style = document.createElement("style");
    style.id = "toast-style";
    style.textContent = `
      @keyframes toastIn { from { opacity:0; transform:translateX(40px); } to { opacity:1; transform:translateX(0); } }
    `;
    document.head.appendChild(style);
  }

  getToastContainer().appendChild(toast);
  setTimeout(() => removeToast(toast), duration);
  return toast;
}

function removeToast(toast) {
  toast.style.opacity = "0";
  setTimeout(() => toast.remove(), 300);
}

// ─── Star Rating Renderer ─────────────────────────────────────
function renderStars(rating, max = 5) {
  let html = "";
  for (let i = 1; i <= max; i++) {
    if (i <= Math.floor(rating))      html += `<span style="color:#F4C430">★</span>`;
    else if (i - 0.5 <= rating)      html += `<span style="color:#F4C430">½</span>`;
    else                              html += `<span style="color:#D1D5DB">★</span>`;
  }
  return html;
}

// ─── Crowd Level Helper ────────────────────────────────────────
function getCrowdLevel(activeOrderCount) {
  if (activeOrderCount < 3)  return { label:"Low",    color:"#ECFDF5", text:"#065F46" };
  if (activeOrderCount <= 7) return { label:"Medium", color:"#FFFBEB", text:"#78350F" };
  return                            { label:"High",   color:"#FEF2F2", text:"#7F1D1D" };
}

function getRefundInfo(status, policy = null) {
  const rules = policy?.rules || DEFAULT_REFUND_POLICY.rules;
  const pct = Number(rules[status] ?? 0);
  if (pct >= 100) return { pct: 100, label: "Full Refund (100%)" };
  if (pct > 0) return { pct, label: `Partial Refund (${pct}%)` };
  return { pct: 0, label: "No Refund (0%)" };
}

// ─── Session Helpers ───────────────────────────────────────────
function getSession() {
  // Use sessionStorage natively for 100% Tab-to-Tab isolation
  return JSON.parse(sessionStorage.getItem(SESSION_KEY) || "null");
}

function saveSession(data, remember = true) {
  const session = {
    ...data,
    loginTime:  new Date().toISOString(),
    expiresAt:  new Date(Date.now() + 3600000).toISOString() // 1 hour per tab
  };
  
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
  
  // Wipe any legacy localStorage bleeding
  localStorage.removeItem(SESSION_KEY);
  localStorage.removeItem("cb_session_student");
  localStorage.removeItem("cb_session_admin");
  
  return session;
}

function clearSession() {
  sessionStorage.removeItem(SESSION_KEY);
  sessionStorage.removeItem(CART_KEY);
}

function isSessionValid(session) {
  if (!session) return false;
  return new Date(session.expiresAt) > new Date();
}

// ─── Modal Helpers ─────────────────────────────────────────────
function openModal(id) {
  const el = document.getElementById(id);
  if (el) { el.style.display = "flex"; el.classList.add("active"); }
}

function closeModal(id) {
  const el = document.getElementById(id);
  if (el) { el.style.display = "none"; el.classList.remove("active"); }
}

function createModalHTML(id, title, bodyHTML, footerHTML = "") {
  return `
    <div id="${id}" class="modal-overlay" style="display:none" onclick="if(event.target===this)closeModal('${id}')">
      <div class="modal-box">
        <div class="modal-header">
          <h3 class="modal-title">${title}</h3>
          <button class="modal-close" onclick="closeModal('${id}')" aria-label="Close">✕</button>
        </div>
        <div class="modal-body">${bodyHTML}</div>
        ${footerHTML ? `<div class="modal-footer">${footerHTML}</div>` : ""}
      </div>
    </div>`;
}

function openLegalModal(type) {
  const modalId = "legal-modal-" + type;
  let title = "";
  let content = "";
  
  if (type === 'privacy') {
    title = "Privacy Policy";
    content = `
      <div style="text-align: left; padding: 10px; max-height: 60vh; overflow-y: auto;">
        <h4 style="margin-top: 0; color: var(--accent);">1. Data Collection Policy</h4>
        <p style="margin-bottom:16px; font-size:14px; color:var(--text-dark)"><strong>What we collect:</strong> We gather data such as your name, student ID, email, IP addresses, and payment details (processed securely).<br>
        <strong>How we collect it:</strong> Data is collected via registration forms, online orders, and automatically through functional cookies.</p>
        
        <h4 style="margin-top: 0; color: var(--accent);">2. Purpose of Use Policy</h4>
        <p style="margin-bottom:16px; font-size:14px; color:var(--text-dark)"><strong>Why we use it:</strong> We use your information strictly for processing your food orders, communicating menu availability, and improving our application's performance.</p>
        
        <h4 style="margin-top: 0; color: var(--accent);">3. Cookies and Tracking Policy</h4>
        <p style="margin-bottom:16px; font-size:14px; color:var(--text-dark)"><strong>Cookies:</strong> We use cookies to safely track your logged-in session, remember choices, and analyze traffic.<br>
        <strong>Analytics:</strong> Third-party tools like Google Analytics may be used for website telemetry.</p>
        
        <h4 style="margin-top: 0; color: var(--accent);">4. Third-Party Sharing and Data Transfers</h4>
        <p style="margin-bottom:16px; font-size:14px; color:var(--text-dark)"><strong>Service Providers:</strong> Secure payment processors (e.g. Razorpay) have limited access to data to facilitate checkout.<br>
        <strong>University/Law:</strong> Data may be shared to comply with Amity University policies or mandatory legal obligations.</p>
        
        <h4 style="margin-top: 0; color: var(--accent);">5. Data Protection and Retention Policy</h4>
        <p style="margin-bottom:16px; font-size:14px; color:var(--text-dark)"><strong>Security:</strong> All databases are protected via industry-standard SSL encryption and secure firewalls.<br>
        <strong>Retention:</strong> Your data is retained as long as you are actively enrolled or until you request its deletion.</p>
        
        <h4 style="margin-top: 0; color: var(--accent);">6. User Rights and Choices</h4>
        <p style="margin-bottom:16px; font-size:14px; color:var(--text-dark)"><strong>Rights:</strong> You reserve the right to access, update, correct, or delete your personal data via the profile editor.<br>
        <strong>Opt-Out:</strong> You may opt-out of optional notifications within account settings.</p>
        
        <h4 style="margin-top: 0; color: var(--accent);">7. Contact Information</h4>
        <p style="margin-bottom:16px; font-size:14px; color:var(--text-dark)">For any privacy-related inquiries, please contact the Amity University DPO or admin desk.</p>
        
        <h4 style="margin-top: 0; color: var(--accent);">8. Updates to the Policy</h4>
        <p style="margin-bottom:16px; font-size:14px; color:var(--text-dark)">We reserve the right to update this policy periodically. Registered users will be notified on their dashboard regarding major changes.</p>
      </div>
    `;
  } else if (type === 'terms') {
    title = "Terms of Service";
    content = `
      <div style="text-align: left; padding: 10px; max-height: 60vh; overflow-y: auto;">
        <p style="margin-bottom:16px; font-size:14px; color:var(--text-dark)">By using CampusBites, you agree to these Terms of Service, combining digital platform protections with rules for on-campus dining.</p>
        
        <h3 style="margin-top: 24px; margin-bottom: 8px; color: var(--accent);">Dining & Platform Specifics</h3>
        
        <h4 style="margin-top: 0; color: var(--accent);">Meal Plan Enrollment & Eligibility</h4>
        <p style="margin-bottom:16px; font-size:14px; color:var(--text-dark)">Account registration and ordering through this platform are restricted to bonafide students, faculty, and staff of Amity University. Accounts and ordering privileges are strictly non-transferable.</p>
        
        <h4 style="margin-top: 0; color: var(--accent);">Billing & Payments</h4>
        <p style="margin-bottom:16px; font-size:14px; color:var(--text-dark)">Orders must be paid in full at checkout via the supported payment gateways. Payment deadlines and billing cycles for vendor settlements apply to authorized vendors only.</p>
        
        <h4 style="margin-top: 0; color: var(--accent);">Refunds & Cancellations</h4>
        <p style="margin-bottom:16px; font-size:14px; color:var(--text-dark)">Order cancellations made before preparation begins are eligible for a full refund. Cancellations made while an order is being prepared are eligible for a partial (50%) refund. Ready or picked-up orders are strictly non-refundable.</p>
        
        <h4 style="margin-top: 0; color: var(--accent);">Operating Hours</h4>
        <p style="margin-bottom:16px; font-size:14px; color:var(--text-dark)">Amity University and independent campus vendors reserve the right to modify operating times and dining hours based on campus demand, holidays, or unforeseen institutional closures.</p>
        
        <h4 style="margin-top: 0; color: var(--accent);">Food Safety & Hygiene</h4>
        <p style="margin-bottom:16px; font-size:14px; color:var(--text-dark)">All vendors operating on CampusBites adhere strictly to local health standards, FSSAI regulations, and university hygiene mandates. Vendors bear the sole responsibility for food quality and safety metrics.</p>

        <h3 style="margin-top: 24px; margin-bottom: 8px; color: var(--accent);">Digital Platform Protections</h3>

        <h4 style="margin-top: 0; color: var(--accent);">Acceptance of Terms</h4>
        <p style="margin-bottom:16px; font-size:14px; color:var(--text-dark)">By creating an account and placing orders on CampusBites, you constitute explicit agreement to abide by these terms entirely.</p>

        <h4 style="margin-top: 0; color: var(--accent);">Acceptable Conduct</h4>
        <p style="margin-bottom:16px; font-size:14px; color:var(--text-dark)">You agree not to misuse the platform. Activities such as hacking, data scraping, placing fraudulent orders, or harassing vendors and other users are strictly prohibited and may result in university disciplinary action.</p>

        <h4 style="margin-top: 0; color: var(--accent);">Limitation of Liability</h4>
        <p style="margin-bottom:16px; font-size:14px; color:var(--text-dark)">The university and the developers of CampusBites are not liable for indirect damages, service interruptions, missed pickup times, or graphical errors on the site.</p>

        <h4 style="margin-top: 0; color: var(--accent);">Intellectual Property</h4>
        <p style="margin-bottom:16px; font-size:14px; color:var(--text-dark)">Amity University and the platform creators assert ownership over the website's unique code, graphics, logos, and UI elements. Vendor-uploaded menu graphics remain property of the respective vendor.</p>

        <h4 style="margin-top: 0; color: var(--accent);">Privacy Policy Link</h4>
        <p style="margin-bottom:16px; font-size:14px; color:var(--text-dark)">To understand how your data (like student ID and order preferences) is handled, processed, and protected, please review our <a href="#" onclick="openLegalModal('privacy'); return false;" style="color:var(--accent); text-decoration:underline;">Privacy Policy</a>.</p>
      </div>
    `;
  }
  
  let modalEl = document.getElementById(modalId);
  if (!modalEl) {
    document.body.insertAdjacentHTML('beforeend', createModalHTML(modalId, title, content));
  }
  openModal(modalId);
}

// ─── Debounce ──────────────────────────────────────────────────
function debounce(fn, delay = 300) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), delay); };
}

// ─── Paginate ─────────────────────────────────────────────────
function paginate(arr, page, perPage = 10) {
  const start = (page - 1) * perPage;
  return { items: arr.slice(start, start + perPage), total: arr.length, pages: Math.ceil(arr.length / perPage) };
}

// ─── Capitalize ───────────────────────────────────────────────
function capitalize(str) {
  return str ? str.charAt(0).toUpperCase() + str.slice(1) : "";
}

// ─── jsPDF Wrapper ────────────────────────────────────────────
// Called by invoice.js — assumes jsPDF is loaded via CDN
function getPDFInstance() {
  if (typeof jspdf !== "undefined") return new jspdf.jsPDF();
  if (typeof jsPDF  !== "undefined") return new jsPDF();
  throw new Error("jsPDF library not loaded.");
}

// ─── Export CSV ───────────────────────────────────────────────
function downloadCSV(data, filename = "export.csv") {
  if (!data.length) return showToast("No data to export", "warning");
  const headers = Object.keys(data[0]);
  const rows    = data.map(row => headers.map(h => `"${String(row[h] ?? "").replace(/"/g,'""')}"`).join(","));
  const csv     = [headers.join(","), ...rows].join("\n");
  const blob    = new Blob([csv], { type:"text/csv" });
  const url     = URL.createObjectURL(blob);
  const a       = Object.assign(document.createElement("a"), { href:url, download:filename });
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
  showToast(`Downloaded ${filename}`, "success");
}

// ─── Load external script dynamically ─────────────────────────
function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const s = document.createElement("script");
    s.src = src; s.onload = resolve; s.onerror = reject;
    document.head.appendChild(s);
  });
}

// ─── Status badge helper ──────────────────────────────────────
const STATUS_STYLES = {
  awaiting_payment: { label:"Awaiting Payment", color:"#78350F", bg:"#FFFBEB", dot:"#F59E0B" },
  pending:          { label:"Pending",          color:"#78350F", bg:"#FFFBEB", dot:"#F59E0B" },
  accepted:         { label:"Accepted",         color:"#1E3A5F", bg:"#EFF6FF", dot:"#3B82F6" },
  preparing:        { label:"Preparing",        color:"#4C1D95", bg:"#F5F3FF", dot:"#8B5CF6" },
  ready:            { label:"Ready",            color:"#065F46", bg:"#ECFDF5", dot:"#10B981" },
  verified:         { label:"Verified",         color:"#065F46", bg:"#ECFDF5", dot:"#10B981" },
  completed:        { label:"Completed",        color:"#065F46", bg:"#D1FAE5", dot:"#059669" },
  payment_failed:   { label:"Payment Failed",   color:"#7F1D1D", bg:"#FEF2F2", dot:"#EF4444" },
  cancelled:        { label:"Cancelled",        color:"#7F1D1D", bg:"#FEF2F2", dot:"#EF4444" },
  refunded:         { label:"Refunded",         color:"#1E3A5F", bg:"#EFF6FF", dot:"#3B82F6" }
};

function statusBadgeHTML(status) {
  const s = STATUS_STYLES[status] || { label:capitalize(status), color:"#374151", bg:"#F3F4F6", dot:"#9CA3AF" };
  return `<span class="status-badge" style="background:${s.bg};color:${s.color}">
    <span style="display:inline-block;width:7px;height:7px;border-radius:50%;background:${s.dot};margin-right:5px;vertical-align:middle"></span>
    ${s.label}
  </span>`;
}

// ─── Scroll reveal init ────────────────────────────────────────
function initScrollReveal() {
  const els = document.querySelectorAll("[data-reveal]");
  if (!els.length) return;
  const obs = new IntersectionObserver(entries => {
    entries.forEach(e => {
      if (e.isIntersecting) {
        e.target.classList.add("revealed");
        obs.unobserve(e.target);
      }
    });
  }, { threshold: 0.1 });
  els.forEach(el => { el.classList.add("reveal-init"); obs.observe(el); });
}

document.addEventListener("DOMContentLoaded", () => {
  initScrollReveal();
  // Inject reveal CSS
  if (!document.getElementById("reveal-style")) {
    const style = document.createElement("style");
    style.id = "reveal-style";
    style.textContent = `
      .reveal-init { opacity:0; transform:translateY(24px); transition:opacity .5s ease, transform .5s ease; }
      .revealed    { opacity:1; transform:translateY(0); }
    `;
    document.head.appendChild(style);
  }
});
