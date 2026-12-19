// ============================================================
//  Kuksi / CampusBites — js/auth.js
//  Firebase Auth + server-enforced registration & role guards.
//  Never stores passwords in Firestore; never trusts client role.
// ============================================================

function initAuthUI() {
  const loginForm = document.getElementById("login-form");
  const signupForm = document.getElementById("signup-form");
  const btnShowLogin = document.getElementById("show-login");
  const btnShowSignup = document.getElementById("show-signup");

  if (loginForm && signupForm) {
    btnShowSignup?.addEventListener("click", (e) => {
      e.preventDefault();
      loginForm.classList.add("hidden");
      signupForm.classList.remove("hidden");
    });
    btnShowLogin?.addEventListener("click", (e) => {
      e.preventDefault();
      signupForm.classList.add("hidden");
      loginForm.classList.remove("hidden");
    });

    loginForm.addEventListener("submit", handleLogin);
    signupForm.addEventListener("submit", handleSignup);
  }

  const adminLoginForm = document.getElementById("admin-login-form");
  if (adminLoginForm) {
    adminLoginForm.addEventListener("submit", handleLogin);
  }
}

function getRedirectForRole(role) {
  if (role === ROLES.OWNER) return "owner.html";
  if (role === ROLES.STAFF) return "admin.html";
  if (role === ROLES.FACULTY) return "faculty.html";
  return "student.html";
}

function getLoginPageForRole(requiredRoles) {
  const roles = Array.isArray(requiredRoles) ? requiredRoles : [requiredRoles];
  if (roles.includes(ROLES.STAFF) || roles.includes(ROLES.OWNER)) return "admin-login.html";
  if (roles.includes(ROLES.FACULTY)) return "faculty-login.html";
  return "student-login.html";
}

// ─── Login Logic ───────────────────────────────────────────────
async function handleLogin(e) {
  e.preventDefault();
  const form = e.target;
  const btn = form.querySelector('button[type="submit"]');
  const originalBtnText = btn.textContent;
  const email = form.email.value.trim().toLowerCase();
  const password = form.password.value;
  const remember = form.remember ? form.remember.checked : true;
  const portalHint = form.dataset.role || ROLES.STUDENT;

  if (portalHint === ROLES.STUDENT) {
    if (!email.endsWith("@s.amity.edu") && !email.endsWith("@amity.edu")) {
      showToast("Use your student email ID (@s.amity.edu)", "error");
      return;
    }
  } else if (portalHint === ROLES.FACULTY) {
    if (!email.endsWith("@blr.amity.edu")) {
      showToast("Use your faculty email ID (@blr.amity.edu)", "error");
      return;
    }
  }

  btn.disabled = true;
  btn.innerHTML = `<span class="loader-spinner" style="width:20px;height:20px;border-width:2px;display:inline-block;"></span>`;

  try {
    const { user } = await AUTH.signIn(email, password);
    const tokenResult = await user.getIdTokenResult(true);
    const claims = tokenResult.claims || {};

    if (claims.disabled === true) {
      await AUTH.signOut();
      throw new Error("Your account has been disabled. Contact the administrator.");
    }

    if (!claims.role) {
      await AUTH.signOut();
      throw new Error("Account role is not provisioned. Please contact the administrator.");
    }

    const userData = await DB.getUser(user.uid);
    if (!userData || userData.disabled === true) {
      await AUTH.signOut();
      throw new Error("Account profile unavailable or disabled.");
    }

    // Enforce portal separation: staff/owner must use staff portal; students/faculty use theirs
    if ((portalHint === "admin" || portalHint === ROLES.STAFF) &&
        claims.role !== ROLES.STAFF && claims.role !== ROLES.OWNER) {
      await AUTH.signOut();
      throw new Error("Please sign in through the Student or Faculty portal.");
    }
    if ((portalHint === ROLES.STUDENT || portalHint === ROLES.FACULTY) &&
        claims.role !== ROLES.STUDENT && claims.role !== ROLES.FACULTY) {
      await AUTH.signOut();
      throw new Error("Please sign in through the Staff & Owner portal.");
    }

    saveSession({
      userId: user.uid,
      email: userData.email,
      role: claims.role,
      vendorId: claims.vendorId || null,
      permissions: claims.permissions || null,
      name: userData.name
    }, remember);

    showToast("Login successful! Redirecting...", "success");
    setTimeout(() => {
      window.location.href = getRedirectForRole(claims.role);
    }, 600);
  } catch (err) {
    console.error(err);
    showToast(err.message || "Invalid credentials", "error");
    btn.disabled = false;
    btn.textContent = originalBtnText;
  }
}

// ─── Signup Logic (Student / Faculty only; role set server-side) ─
async function handleSignup(e) {
  e.preventDefault();
  const form = e.target;
  const btn = form.querySelector('button[type="submit"]');
  const originalBtnText = btn.textContent;
  const name = form.name.value.trim();
  const email = form.email.value.trim().toLowerCase();
  const phone = form.phone.value.trim();
  const dob = form.dob.value;
  const password = form.password.value;
  const requestedPortal = form.dataset.role === ROLES.FACULTY ? ROLES.FACULTY : ROLES.STUDENT;

  const passwordRegex = /^(?=.*[A-Z])(?=.*\d)(?=.*[!@#$%^&*()_\-+={}\[\]:;"'<>,.?/\\|~`]).{8,}$/;
  if (!passwordRegex.test(password)) {
    showToast(
      "Password must be at least 8 characters long, contain at least one capital letter, one number, and one special character.",
      "error",
      5000
    );
    return;
  }

  if (requestedPortal === ROLES.STUDENT) {
    if (!email.endsWith("@s.amity.edu") && !email.endsWith("@amity.edu")) {
      showToast("Use your student email ID (@s.amity.edu)", "error");
      return;
    }
  } else if (requestedPortal === ROLES.FACULTY) {
    if (!email.endsWith("@blr.amity.edu")) {
      showToast("Use your faculty email ID (@blr.amity.edu)", "error");
      return;
    }
  }

  btn.disabled = true;
  btn.innerHTML = `<span class="loader-spinner" style="width:20px;height:20px;border-width:2px;display:inline-block;"></span>`;

  try {
    const { user } = await AUTH.signUp(email, password);

    let regResult;
    try {
      regResult = await callFunction("completeRegistration", {
        requestedPortal,
        name,
        phone,
        dob
      });
    } catch (serverErr) {
      await user.delete().catch(() => {});
      await AUTH.signOut().catch(() => {});
      throw serverErr;
    }

    const tokenResult = await user.getIdTokenResult(true);
    const claims = tokenResult.claims || {};
    const profile = regResult.profile;

    saveSession({
      userId: user.uid,
      email: profile.email,
      role: claims.role || profile.role,
      vendorId: null,
      permissions: null,
      name: profile.name
    }, true);

    showToast("Account created successfully!", "success");
    setTimeout(() => {
      window.location.href = getRedirectForRole(claims.role || profile.role);
    }, 600);
  } catch (err) {
    console.error(err);
    showToast(err.message || "Signup failed", "error");
    btn.disabled = false;
    btn.textContent = originalBtnText;
  }
}

// ─── Google Auth Logic (server-enforced domain & role) ─────────
async function handleGoogleAuth(portalRole) {
  initFirebase();
  if (!auth) {
    showToast("Firebase Auth is not initialized properly.", "error");
    return;
  }

  const requestedPortal = portalRole === ROLES.FACULTY ? ROLES.FACULTY : ROLES.STUDENT;

  try {
    const provider = new firebase.auth.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });

    showToast("Opening Google Sign-In...", "info");
    const result = await auth.signInWithPopup(provider);
    const user = result.user;

    let regResult;
    try {
      regResult = await callFunction("completeRegistration", {
        requestedPortal,
        name: user.displayName || "",
        phone: user.phoneNumber || "",
        dob: ""
      });
    } catch (serverErr) {
      await AUTH.signOut().catch(() => {});
      throw serverErr;
    }

    const tokenResult = await user.getIdTokenResult(true);
    const claims = tokenResult.claims || {};
    const profile = regResult.profile;

    if (claims.disabled === true || profile.disabled === true) {
      await AUTH.signOut();
      throw new Error("Your account has been disabled.");
    }

    saveSession({
      userId: user.uid,
      email: profile.email,
      role: claims.role || profile.role,
      vendorId: claims.vendorId || null,
      permissions: claims.permissions || null,
      name: profile.name
    }, true);

    showToast("Google Sign-In successful!", "success");
    setTimeout(() => {
      window.location.href = getRedirectForRole(claims.role || profile.role);
    }, 600);
  } catch (error) {
    if (error.code !== "auth/popup-closed-by-user") {
      console.error("Google Auth Error:", error);
      showToast(error.message || "Google Sign-In failed", "error");
    }
  }
}

// ─── Role Guard (verifies Firebase Auth + server custom claims) ─
async function protectRoute(requiredRoles = null) {
  const user = await AUTH.waitForAuthReady();
  if (!user) {
    clearSession();
    window.location.href = requiredRoles ? getLoginPageForRole(requiredRoles) : "index.html";
    return null;
  }

  try {
    const tokenResult = await user.getIdTokenResult(true);
    const claims = tokenResult.claims || {};

    if (claims.disabled === true || !claims.role) {
      await AUTH.signOut();
      clearSession();
      window.location.href = "index.html";
      return null;
    }

    const userData = await DB.getUser(user.uid);
    if (!userData || userData.disabled === true) {
      await AUTH.signOut();
      clearSession();
      window.location.href = "index.html";
      return null;
    }

    const allowed = requiredRoles
      ? (Array.isArray(requiredRoles) ? requiredRoles : [requiredRoles])
      : null;

    if (allowed && !allowed.includes(claims.role)) {
      window.location.href = getRedirectForRole(claims.role);
      return null;
    }

    return saveSession({
      userId: user.uid,
      email: userData.email,
      role: claims.role,
      vendorId: claims.vendorId || null,
      permissions: claims.permissions || null,
      name: userData.name
    }, true);
  } catch (err) {
    console.error("Route protection check failed:", err);
    clearSession();
    window.location.href = "index.html";
    return null;
  }
}

// ─── Logout Helper ─────────────────────────────────────────────
async function performLogout() {
  await AUTH.signOut();
  clearSession();
  window.location.href = "index.html";
}

document.addEventListener("DOMContentLoaded", initAuthUI);
