// ============================================================
//  Kuksi / CampusBites — js/landing.js
//  Landing page logic and outlet showcase rendering.
// ============================================================

const LandingApp = {
  async init() {
    const user = await AUTH.waitForAuthReady();
    let isSignedIn = false;

    if (user) {
      try {
        const tokenResult = await user.getIdTokenResult();
        const claims = tokenResult.claims || {};
        if (claims.role && claims.disabled !== true) {
          isSignedIn = true;
          const heroBtnCont = document.getElementById("hero-action-buttons");
          if (heroBtnCont) {
            if (claims.role === ROLES.OWNER) {
              heroBtnCont.innerHTML = `<button class="btn btn-accent btn-lg" onclick="window.location.href='owner.html'">Open Owner Dashboard</button>`;
            } else if (claims.role === ROLES.STAFF) {
              heroBtnCont.innerHTML = `<button class="btn btn-accent btn-lg" onclick="window.location.href='admin.html'">Manage My Shop</button>`;
            } else if (claims.role === ROLES.FACULTY) {
              heroBtnCont.innerHTML = `<button class="btn btn-accent btn-lg" onclick="window.location.href='faculty.html'">Open Dashboard</button>`;
            } else {
              heroBtnCont.innerHTML = `<button class="btn btn-accent btn-lg" onclick="window.location.href='student.html'">Open Dashboard</button>`;
            }
          }
        }
      } catch (err) {
        console.warn("Could not inspect auth claims on landing:", err.message);
      }
    }

    await this.renderVendors(isSignedIn);

    window.addEventListener("scroll", debounce(() => {
      const nav = document.querySelector(".navbar");
      if (!nav) return;
      if (window.scrollY > 50) nav.style.boxShadow = "0 4px 20px rgba(0,0,0,0.15)";
      else nav.style.boxShadow = "none";
    }, 50));
  },

  async renderVendors(isSignedIn) {
    const gridEl = document.getElementById("featured-vendors");
    if (!gridEl) return;

    let vendors = [];
    if (isSignedIn) {
      try {
        vendors = await DB.getVendors();
        vendors.sort((a, b) => {
          if (a.isOpen === b.isOpen) return (b.rating || 0) - (a.rating || 0);
          return a.isOpen ? -1 : 1;
        });
      } catch (err) {
        console.warn("Failed to load live vendors:", err.message);
      }
    }

    if (!vendors.length) {
      gridEl.innerHTML = PUBLIC_OUTLETS.map((v) => `
        <a href="student-login.html" class="vendor-card" data-reveal>
          <div class="vendor-card-cover" style="background:${v.coverColor}; color:#fff; display:flex; align-items:center; justify-content:center; overflow:hidden; position:relative;">
            ${v.logo
              ? `<img src="${v.logo}" alt="${v.name}" style="width:100%; height:100%; object-fit:contain; padding:10px; position:absolute; z-index:2; background:${v.coverColor}" onerror="this.style.opacity='0';" />`
              : ""}
            <span style="font-size:48px; position:relative; z-index:1">${v.emoji}</span>
          </div>
          <div class="vendor-card-body">
            <h3 class="vendor-card-name">${v.name}</h3>
            <p class="vendor-card-type truncate">${v.type}</p>
            <div class="vendor-meta">
              <div class="vendor-meta-item">📍 ${v.distance}</div>
              <div class="vendor-meta-item">⏱ ${v.prepTime}</div>
            </div>
            <div class="flex justify-between items-center mt-4">
              <span class="badge badge-primary">Sign in to order</span>
            </div>
          </div>
        </a>
      `).join("");
      initScrollReveal();
      return;
    }

    gridEl.innerHTML = vendors.map((v) => {
      const crowd = getCrowdLevel(v.orderCount || 0);
      return `
        <a href="student.html" class="vendor-card" data-reveal>
          <div class="vendor-card-cover" style="background:${v.coverColor}; color:#fff; display:flex; align-items:center; justify-content:center; overflow:hidden; position:relative;">
            ${v.logo
              ? `<img src="${v.logo}" alt="${v.name}" style="width:100%; height:100%; object-fit:contain; padding:10px; position:absolute; z-index:2; background:${v.coverColor}" onerror="this.style.opacity='0';" />`
              : ""}
            <span style="font-size:48px; position:relative; z-index:1">${v.emoji}</span>
            ${!v.isOpen ? `<div class="closed-banner" style="z-index:3">CLOSED</div>` : ""}
          </div>
          <div class="vendor-card-body">
            <h3 class="vendor-card-name">${v.name}</h3>
            <p class="vendor-card-type truncate">${v.type}</p>
            <div class="vendor-meta">
              <div class="vendor-meta-item">📍 ${v.distance}</div>
              <div class="vendor-meta-item">⏱ ${v.prepTime}</div>
            </div>
            <div class="flex justify-between items-center mt-4">
              <div class="vendor-rating">
                <span class="star">★</span> ${v.rating} <span style="font-weight:400;color:var(--text-light);font-size:12px">(${v.reviewCount})</span>
              </div>
              ${v.isOpen
                ? `<div class="badge" style="background:${crowd.color}; color:${crowd.text}">Crowd: ${crowd.label}</div>`
                : `<div class="badge badge-error">Closed Now</div>`}
            </div>
          </div>
        </a>
      `;
    }).join("");

    initScrollReveal();
  }
};

document.addEventListener("DOMContentLoaded", () => LandingApp.init());
