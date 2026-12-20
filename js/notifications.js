// ============================================================
//  Kuksi / CampusBites — js/notifications.js
//  In-App Notification Feed + Notification Dropdown UI (Firestore)
// ============================================================

const Notifications = {
  feed: [],
  bellBtn: null,
  badgeEl: null,
  dropdownEl: null,
  listEl: null,

  async init() {
    this.bellBtn = document.getElementById("notif-bell");
    if (!this.bellBtn) return;

    this.badgeEl = document.getElementById("notif-badge");
    this.dropdownEl = document.getElementById("notif-dropdown");
    this.listEl = document.getElementById("notif-list-container");

    const markAllBtn = document.getElementById("notif-mark-all");
    const user = await AUTH.waitForAuthReady();
    if (!user) return;

    await this.loadRefreshedFeed(user.uid);

    this.bellBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.toggleDropdown();
    });

    if (markAllBtn) {
      markAllBtn.addEventListener("click", async (e) => {
        e.stopPropagation();
        await DB.markNotificationsRead(user.uid);
        await this.loadRefreshedFeed(user.uid);
      });
    }

    document.addEventListener("click", (e) => {
      if (this.dropdownEl && !this.dropdownEl.classList.contains("hidden")) {
        if (!e.target.closest(".notif-wrapper")) {
          this.dropdownEl.classList.add("hidden");
        }
      }
    });
  },

  async loadRefreshedFeed(userId) {
    try {
      this.feed = await DB.getUserNotifications(userId);
      this.render();
    } catch (err) {
      console.warn("Failed to load notifications:", err.message);
    }
  },

  toggleDropdown() {
    if (!this.dropdownEl) return;
    this.dropdownEl.classList.toggle("hidden");
  },

  render() {
    if (!this.listEl) return;
    const unreadCount = this.feed.filter((n) => !n.read).length;

    if (this.badgeEl) {
      this.badgeEl.textContent = unreadCount > 9 ? "9+" : unreadCount;
      this.badgeEl.style.display = unreadCount > 0 ? "flex" : "none";
    }

    if (this.feed.length === 0) {
      this.listEl.innerHTML = `
        <div class="notif-empty">
          <div style="font-size:32px;margin-bottom:10px;opacity:0.5">📭</div>
          <p>No new notifications</p>
        </div>`;
      return;
    }

    this.listEl.innerHTML = this.feed.map((n) => `
      <div class="notif-item ${n.read ? "" : "unread"}" onclick="Notifications.markAsReadAndNavigate('${escapeHTML(n.id)}', '${escapeHTML(n.relatedOrderId || "")}')">
        <div class="notif-icon">${escapeHTML(n.icon || "🔔")}</div>
        <div class="notif-content">
          <div class="notif-msg">${escapeHTML(n.message)}</div>
          <div class="notif-time">${escapeHTML(formatRelativeTime(n.createdAt))}</div>
        </div>
      </div>
    `).join("");
  },

  async markAsReadAndNavigate(id, orderId) {
    const user = AUTH.currentUser();
    if (!user) return;

    try {
      await DB.markNotificationRead(id);
      await this.loadRefreshedFeed(user.uid);
    } catch (err) {
      console.warn("Failed to mark notification read:", err.message);
    }

    if (this.dropdownEl) this.dropdownEl.classList.add("hidden");

    if (orderId && (window.location.pathname.includes("student.html") || window.location.pathname.includes("faculty.html"))) {
      STUDENT_APP.navigate("orders");
    }
  }
};

document.addEventListener("DOMContentLoaded", () => Notifications.init());
