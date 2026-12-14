// Your own login: details and password.
import { post, esc, head, field, kv, toast, busy, reportError, clearErrors, state } from "../core.js";

export function view(el) {
  const u = state.user;
  el.innerHTML = `${head({ title: "Your account" })}
    <div class="a-grid-2"><div class="a-card"><h2>Details</h2>${kv([["Name", esc(u.name)], ["Email", esc(u.email)], ["Role", u.role === "owner" ? "Owner (full access)" : "Team member"]])}
      <p class="small muted gap-top">${u.role === "owner" ? "Manage logins in Settings → Team." : "Ask the owner to change your name or email."}</p></div>
    <div class="a-card"><h2>Change password</h2><form class="a-form" novalidate style="gap:14px">
      ${field({ name: "current", label: "Current password", type: "password", attrs: 'autocomplete="current-password"' })}
      ${field({ name: "password", label: "New password", type: "password", hint: "At least 10 characters.", attrs: 'autocomplete="new-password"' })}
      ${field({ name: "confirm", label: "Type it again", type: "password", attrs: 'autocomplete="new-password"' })}
      <div><button class="btn btn-primary btn-sm" type="submit">Change password</button></div></form></div></div>`;
  const f = el.querySelector("form");
  f.addEventListener("submit", async (e) => {
    e.preventDefault(); clearErrors(f);
    if (f.password.value !== f.confirm.value) return reportError(f, { field: "confirm", message: "The two passwords don't match." });
    const btn = f.querySelector('button[type="submit"]'); busy(btn, true, "Saving…");
    try { await post("/api/admin/password", { current: f.current.value, password: f.password.value }); f.reset(); busy(btn, false); toast("Password changed. Other devices have been signed out.", "ok"); }
    catch (err) { busy(btn, false); reportError(f, err); }
  });
}
