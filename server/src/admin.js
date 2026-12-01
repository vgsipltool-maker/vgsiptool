'use strict';
/* Account ownership. Node version of designateSuperAdmin() from the old Apps Script set-up (backend/Setup.gs), with the same rules:
   - the person must already exist and have activated the account (a password is set);
   - only ONE Super Admin exists: moving ownership turns the previous owner into an ordinary Admin (not deleted, not locked out of their data screens);
   - every use is written to the audit trail. Not reachable from the web app: it is run on the server by whoever controls it. */
function designateSuperAdmin(engine, email, mode) {
  const ctx = engine.ctx(), VGS = engine.VGS; email = String(email || '').trim().toLowerCase();
  return ctx.lock.run(() => {
    const u = ctx.repo.users.byEmail(email); if (!u) throw new Error('No user with this email. Create the account first (node tools/setup.cjs --admin-name ... --admin-email ... --admin-password ...).');
    if (!u.password_hash) throw new Error('This account has not been activated yet (no password is set).');
    const cur = ctx.repo.users.all().filter((x) => VGS.ACC.isSuper(x))[0], moving = !!cur && cur.user_id !== u.user_id;
    if (moving && mode !== 'MOVE') throw new Error('A Super Admin already exists (' + cur.email + '). Pass --move to transfer ownership; the previous owner becomes an ordinary Admin.');
    if (moving) { cur.is_super = ''; ctx.repo.users.save(cur); }
    u.is_super = 'TRUE'; u.role = 'Admin'; u.status = 'Active'; ctx.repo.users.save(u);
    VGS.audit(ctx, null, [{ module: 'Access', action: moving ? 'SUPER_ADMIN_MOVED' : 'SUPER_ADMIN_SET', ref_type: 'User', ref_id: u.user_id, field: 'super admin', from: cur ? cur.email : '', to: u.email, reason: 'set from the server tools' }]);
    return { email: u.email, previous_owner: moving ? cur.email : '' };
  });
}
module.exports = { designateSuperAdmin };
