/* Screens that exist in the original app but have not been moved to the React app yet. Honest placeholder: no fake data, no dead form.
   Access is still decided by the same rules as the sidebar (the server enforces them on every call anyway). */
export function PendingPage({ title, trail }) {
  return (
    <>
      <div className="page-head"><div><h1>{title}</h1>{trail ? <div className="sub">{trail}</div> : null}</div></div>
      <div className="banner warn" id="pending-note">
        <b>Not available in this version yet.</b> This screen has not been moved to the new web app. It is still part of the VGS FLOW app you already use.
      </div>
    </>
  );
}

export function NoAccessPage() {
  return (
    <>
      <div className="page-head"><div><h1>No access</h1></div></div>
      <div className="banner warn">You do not have access to this page. Ask the Super Admin if you need it.</div>
    </>
  );
}

export function NotFoundPage() {
  return (
    <>
      <div className="page-head"><div><h1>Not found</h1></div></div>
      <div className="banner warn">There is no such page. Use the menu on the left.</div>
    </>
  );
}
