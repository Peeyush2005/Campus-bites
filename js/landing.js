// ============================================================
//  Kuksi — js/landing.js
//  Single-restaurant landing page: auth-aware hero CTA and
//  live "Today's Menu" preview (via getPublicMenuPreview or Firestore).
// ============================================================

const LandingApp = {
  _previewEndpoint() {
    if (isEmulatorEnvironment()) {
      return `http://127.0.0.1:5001/${firebaseConfig.projectId}/${FUNCTIONS_REGION}/getPublicMenuPreview`;
    }
    return `https://${FUNCTIONS_REGION}-${firebaseConfig.projectId}.cloudfunctions.net/getPublicMenuPreview`;
  },

  async init() {
    const user = await AUTH.waitForAuthReady();
    let isSignedIn = false;
    let ctaHref = "student-login.html";

    if (user) {
      try {
        const tokenResult = await user.getIdTokenResult();
        const claims = tokenResult.claims || {};
        if (claims.role && claims.disabled !== true) {
          isSignedIn = true;
          const heroBtnCont = document.getElementById("hero-action-buttons");
          if (claims.role === ROLES.OWNER) {
            ctaHref = "owner.html";
            if (heroBtnCont) {
              heroBtnCont.innerHTML = `<button class="btn btn-accent btn-lg" onclick="window.location.href='owner.html'">Open Owner Console</button>`;
            }
          } else if (claims.role === ROLES.STAFF) {
            ctaHref = "admin.html";
            if (heroBtnCont) {
              heroBtnCont.innerHTML = `<button class="btn btn-accent btn-lg" onclick="window.location.href='admin.html'">Open Staff Portal</button>`;
            }
          } else if (claims.role === ROLES.FACULTY) {
            ctaHref = "faculty.html";
            if (heroBtnCont) {
              heroBtnCont.innerHTML = `<button class="btn btn-accent btn-lg" onclick="window.location.href='faculty.html'">View Menu &amp; Order</button>`;
            }
          } else {
            ctaHref = "student.html";
            if (heroBtnCont) {
              heroBtnCont.innerHTML = `<button class="btn btn-accent btn-lg" onclick="window.location.href='student.html'">View Menu &amp; Order</button>`;
            }
          }
        }
      } catch (err) {
        console.warn("Could not inspect auth claims on landing:", err.message);
      }
    }

    await this.renderMenuPreview(isSignedIn, ctaHref);

    if (typeof DemoBackend !== "undefined") {
      DemoBackend.subscribe(() => {
        this.renderMenuPreview(isSignedIn, ctaHref);
      });
    }

    window.addEventListener("scroll", debounce(() => {
      const nav = document.querySelector(".navbar");
      if (!nav) return;
      if (window.scrollY > 50) nav.style.boxShadow = "0 4px 20px rgba(0,0,0,0.15)";
      else nav.style.boxShadow = "none";
    }, 50));
  },

  async renderMenuPreview(isSignedIn, ctaHref) {
    const statusEl = document.getElementById("landing-restaurant-status");
    const gridEl = document.getElementById("menu-preview-grid");
    if (!gridEl) return;

    let restaurant = null;
    let items = [];

    if (typeof DemoBackend !== "undefined") {
      const preview = DemoBackend.getPublicMenuPreview();
      restaurant = preview.restaurant;
      items = preview.items;
    } else {
      try {
        const res = await fetch(this._previewEndpoint(), { method: "GET" });
        if (res.ok) {
          const data = await res.json();
          restaurant = data.restaurant || null;
          items = Array.isArray(data.items) ? data.items : [];
        }
      } catch (_) {
        // Fallback for signed-in users if HTTP preview endpoint is unavailable
      }
    }

    if (items.length === 0 && isSignedIn) {
      try {
        const [restDoc, menuDocs] = await Promise.all([
          DB.getRestaurant(),
          DB.getMenuItems(RESTAURANT_ID)
        ]);
        restaurant = restDoc;
        items = menuDocs
          .filter((i) => i.available === true && isMenuItemWithinSchedule(i))
          .slice(0, 12);
      } catch (_) {}
    }

    if (statusEl && restaurant) {
      const isOpen = restaurant.isOpen === true;
      statusEl.innerHTML = `<span class="badge ${isOpen ? "badge-success" : "badge-error"}">${isOpen ? "OPEN NOW" : "CURRENTLY CLOSED"}</span>`;
    }

    if (items.length === 0) {
      gridEl.innerHTML = `
        <div class="empty-state" style="grid-column:1 / -1; background:var(--white); border:1px solid var(--border); border-radius:var(--radius-md); padding:40px 24px">
          <div class="empty-icon">🍽️</div>
          <h3>Menu is being updated</h3>
          <p>Sign in to view live availability and place your order from ${escapeHTML(RESTAURANT_NAME)}.</p>
          <a href="${escapeHTML(ctaHref)}" class="btn btn-primary mt-4">${isSignedIn ? "Open Menu" : "Sign In to Order"}</a>
        </div>
      `;
      return;
    }

    gridEl.innerHTML = items.map((item) => {
      const media = item.photoUrl
        ? `<img src="${escapeHTML(item.photoUrl)}" alt="${escapeHTML(item.name)}" class="preview-item-photo" loading="lazy" onerror="this.style.display='none'; if(this.nextElementSibling) this.nextElementSibling.style.display='flex';" /><span class="preview-item-emoji-fallback" style="display:none">${escapeHTML(item.emoji || "🍽️")}</span>`
        : `<span>${escapeHTML(item.emoji || "🍽️")}</span>`;
      return `
        <a href="${escapeHTML(ctaHref)}" class="preview-menu-card" data-reveal>
          <div class="preview-item-media">${media}</div>
          <div class="preview-item-body">
            <div class="preview-item-title-row">
              <h3 class="preview-item-name">${escapeHTML(item.name)}</h3>
              ${item.isSpecial ? `<span class="badge" style="background:#FEF3C7;color:#92400E;font-size:10px">★ Special</span>` : ""}
            </div>
            ${item.description ? `<p class="preview-item-desc">${escapeHTML(item.description)}</p>` : `<p class="preview-item-cat">${escapeHTML(item.category || "")}</p>`}
            <div class="preview-item-footer">
              <span class="preview-item-price">${formatPrice(item.price)}</span>
              <span class="text-xs text-primary font-600">${isSignedIn ? "Order →" : "Sign in to order →"}</span>
            </div>
          </div>
        </a>
      `;
    }).join("");

    initScrollReveal();
  }
};

document.addEventListener("DOMContentLoaded", () => LandingApp.init());
