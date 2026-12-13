/* Sign in with Supabase: email + password first, then a code sent to your email. */

// Paste your two values here (Supabase dashboard > Project Settings)
const SUPABASE_URL = "https://pxkvtouyoeydetnzmuad.supabase.co";
const SUPABASE_KEY = "sb_publishable_e0sBE0QNQ15EhXjchCObPg_ivB2eHIN";  

const ready = SUPABASE_URL.startsWith("https://");
// we don't keep the session, so refreshing the page means signing in again
const sb = ready
  ? supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: { persistSession: false },
    })
  : null;

let pendingEmail = "";
let signingUp = false; // true while a new user is confirming their email
const say = (text) => ($("e").textContent = text);

// 1 = sign in, 2 = enter code, 3 = create account
function showStep(n) {
  $("step1").hidden = n !== 1;
  $("step2").hidden = n !== 2;
  $("signup").hidden = n !== 3;
  document.querySelector("#login h2").textContent =
    n === 3 ? "Create account" : "Sign in";
}

function askForCode(email, isNewAccount) {
  pendingEmail = email;
  signingUp = isNewAccount;
  $("code").value = "";
  $("sent").textContent =
    "We sent a code to " + email + ". Check your inbox and spam folder.";
  showStep(2);
  $("code").focus();
}

// stop double clicks while we wait for the server
async function busy(button, work) {
  button.disabled = true;
  say("");
  try {
    await work();
  } catch (err) {
    say("Could not reach Supabase. Check your internet and try again.");
  }
  button.disabled = false;
}

$("go").onclick = () =>
  busy($("go"), async () => {
    if (!ready)
      return say("Add your Supabase URL and key in js/supabase.js first.");
    const email = $("email").value.trim().toLowerCase();

    const first = await sb.auth.signInWithPassword({
      email,
      password: $("p").value,
    });
    // they signed up but never typed their code, so send a new one
    if (first.error?.code === "email_not_confirmed") {
      const again = await sb.auth.resend({ type: "signup", email });
      if (again.error) return say(again.error.message);
      return askForCode(email, true);
    }
    if (first.error) return say(first.error.message);

    // the password was right, but that alone is not enough, so sign back out
    await sb.auth.signOut({ scope: "local" });

    // no role means the admin has not approved them yet
    if (!first.data.user.app_metadata.role)
      return say("Your account is waiting for the admin to approve it.");

    const sent = await sb.auth.signInWithOtp({
      email,
      options: { shouldCreateUser: false },
    });
    if (sent.error) return say(sent.error.message);

    $("p").value = "";
    askForCode(email, false);
  });

$("verify").onclick = () =>
  busy($("verify"), async () => {
    const { data, error } = await sb.auth.verifyOtp({
      email: pendingEmail,
      token: $("code").value.trim(),
      type: "email",
    });
    if (error) return say("That code is wrong or expired.");

    if (signingUp) {
      await sb.auth.signOut({ scope: "local" });
      showStep(1);
      return say(
        "Email confirmed. Please wait for the admin to approve your account.",
      );
    }

    // the role comes from app_metadata, which users cannot edit themselves
    const role = data.user.app_metadata.role;
    const person = USERS.find((u) => u.role === role);
    if (!person) {
      await sb.auth.signOut({ scope: "local" });
      showStep(1);
      return say("Your account has no role yet. Ask the admin to set one.");
    }

    me = { ...person, name: data.user.user_metadata.full_name || person.name };
    me.email = data.user.email;
    log("Login", ROLES[role] + " with email code");
    $("code").value = "";
    showStep(1);
    $("login").style.display = "none";
    $("app").style.display = "grid";
    page = "dash";
    draw();
  });

$("back").onclick = () => {
  showStep(1);
  say("");
};

// ---- new accounts ----
$("sr").innerHTML = Object.entries(ROLES)
  .filter(([key]) => key !== "admin") // nobody can sign up as admin
  .map(([key, label]) => `<option value="${key}">${label}</option>`)
  .join("");
eye($("sp1"));
eye($("sp2"));

$("tosignup").onclick = () => {
  showStep(3);
  say("");
};
$("cancel").onclick = () => {
  showStep(1);
  say("");
};

$("create").onclick = () =>
  busy($("create"), async () => {
    if (!ready)
      return say("Add your Supabase URL and key in js/supabase.js first.");
    const name = $("sn").value.trim();
    const email = $("se").value.trim().toLowerCase();
    const password = $("sp1").value;
    const strong = [/.{12,}/, /[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].every(
      (r) => r.test(password),
    );

    if (!name) return say("Enter your full name.");
    if (!email.includes("@")) return say("Enter a valid email address.");
    if (!strong) return say("That password is too weak.");
    if (password !== $("sp2").value) return say("Passwords do not match.");

    // this is only what they ask for, the admin decides the real role
    const { data, error } = await sb.auth.signUp({
      email,
      password,
      options: { data: { full_name: name, requested_role: $("sr").value } },
    });
    if (error) return say(error.message);
    // Supabase hides duplicates by sending back a user with no identities
    if (data.user?.identities?.length === 0)
      return say("That email already has an account.");
    if (data.session) {
      await sb.auth.signOut({ scope: "local" });
      return say(
        'Turn on "Confirm email" in Supabase, or no code will be sent.',
      );
    }

    $("sp1").value = $("sp2").value = "";
    askForCode(email, true);
  });

// Enter key works too
[
  ["p", "go"],
  ["code", "verify"],
].forEach(([input, button]) =>
  $(input).addEventListener(
    "keydown",
    (e) => e.key === "Enter" && $(button).click(),
  ),
);

// sign out of Supabase too (the app asks "are you sure?" first)
$("loy").addEventListener(
  "click",
  () => sb && sb.auth.signOut({ scope: "local" }),
);

// ---- admin: approve new accounts from the Users page ----
const usersPageBefore = VIEWS.users;
VIEWS.users = () =>
  '<div class="panel" style="margin-bottom:1rem"><h3>Waiting for approval</h3><div id="pending">Loading...</div></div>' +
  usersPageBefore();

async function loadPending() {
  const box = $("pending");
  const { data, error } = await sb.rpc("pending_accounts");
  if (error) return (box.textContent = "Could not load: " + error.message);
  if (!data.length) return (box.textContent = "No one is waiting.");

  // the role they asked for is already selected
  const options = (asked) =>
    Object.entries(ROLES)
      .filter(([key]) => key !== "admin")
      .map(
        ([key, label]) =>
          `<option value="${key}" ${key === asked ? "selected" : ""}>${label}</option>`,
      )
      .join("");

  box.innerHTML = tbl(
    ["Name", "Email", "Role", ""],
    data.map(
      (u) =>
        `<tr><td>${esc(u.full_name || "(no name)")}</td><td>${esc(u.email)}</td>
        <td><select aria-label="Role">${options(u.requested_role)}</select></td>
        <td><button class="btn sm" type="button">Approve</button></td></tr>`,
    ),
  );

  box.querySelectorAll("tbody tr").forEach((row, i) => {
    const button = row.querySelector("button");
    button.onclick = async () => {
      button.disabled = true;
      const role = row.querySelector("select").value;
      const { error } = await sb.rpc("approve_account", {
        user_id: data[i].id,
        new_role: role,
      });
      if (error) {
        button.disabled = false;
        return toast(error.message, true);
      }
      log("Account approved", data[i].email + " as " + ROLES[role]);
      draw();
    };
  });
}

// load the list every time the Users page is shown
const drawBeforeApprovals = draw;
draw = function () {
  drawBeforeApprovals();
  if (page === "users") loadPending();
};

// ---- admin: notification bell for new accounts ----
let waiting = []; // accounts waiting for approval
let wantedEmail = ""; // the notification that was clicked

$("av").insertAdjacentHTML(
  "beforebegin",
  '<button class="btn alt" id="bell" type="button" aria-expanded="false">🔔 <span id="bellCount"></span></button>',
);
document.body.insertAdjacentHTML("beforeend", '<div id="notes" hidden></div>');
document.head.insertAdjacentHTML(
  "beforeend",
  `<style>
  #notes { position: fixed; z-index: 40; width: min(320px, calc(100vw - 24px));
    max-height: 60vh; overflow-y: auto; background: var(--panel); color: var(--ink);
    border: 1px solid var(--line); border-radius: 8px; box-shadow: 0 8px 24px rgba(0,0,0,.35); }
  #notes h3 { font-size: 15px; padding: .8rem 1rem; }
  #notes button { display: block; width: 100%; text-align: left; padding: .7rem 1rem;
    background: none; color: inherit; border: 0; border-top: 1px solid var(--line); cursor: pointer; }
  #notes button:hover { background: rgba(127,127,127,.15); }
  #notes p { padding: .7rem 1rem; color: var(--mute); }
  #notes .nhead { display: flex; justify-content: space-between; align-items: center; gap: 1rem; }
  #notes .nhead h3 { margin: 0; }
  #notes #markRead { width: auto; border: 0; color: var(--hv); font-weight: 600;
    text-decoration: underline; }
  #notes button.unread { background: rgba(244,180,0,.18); box-shadow: inset 4px 0 0 var(--hv); }
  </style>`,
);

function showNotes(open) {
  $("notes").hidden = !open;
  $("bell").setAttribute("aria-expanded", open);
}

// "Mark all read" is remembered in this browser
function readIds() {
  try {
    return JSON.parse(localStorage.getItem("bt_read")) || [];
  } catch (err) {
    return [];
  }
}

// the number on the bell counts only unread ones
function showCount() {
  const read = readIds();
  const n = waiting.filter((u) => !read.includes(u.id)).length;
  $("bellCount").textContent = n || "";
  $("bell").title = n + " unread notification(s)";
}

function markRead(users) {
  const ids = [...new Set([...readIds(), ...users.map((u) => u.id)])];
  try {
    localStorage.setItem("bt_read", JSON.stringify(ids));
  } catch (err) {
    // storage is blocked, so they will show as unread again
  }
  showCount();
}

function fillNotes() {
  const read = readIds();
  const items = waiting.map(
    (u, i) =>
      `<button type="button" data-i="${i}" class="${read.includes(u.id) ? "" : "unread"}"><b>${esc(u.full_name || u.email)}</b> created an account and is waiting for approval.</button>`,
  );
  $("notes").innerHTML =
    '<div class="nhead"><h3>Notifications</h3><button type="button" id="markRead">Mark all read</button></div>' +
    (items.join("") || "<p>No notifications.</p>");

  $("markRead").onclick = (e) => {
    e.stopPropagation(); // keep the list open
    markRead(waiting);
    fillNotes();
  };

  $("notes")
    .querySelectorAll("[data-i]")
    .forEach((b) => {
      b.onclick = () => {
        wantedEmail = waiting[b.dataset.i].email;
        markRead([waiting[b.dataset.i]]); // opening one marks it read
        showNotes(false);
        page = "users";
        q = f = "";
        draw();
      };
    });
}

async function updateBell() {
  const isAdmin = !!me && me.role === "admin";
  $("bell").style.display = isAdmin ? "" : "none";
  if (!isAdmin) return showNotes(false);

  const { data, error } = await sb.rpc("pending_accounts");
  if (error) return;
  waiting = data;
  showCount();
  if (!$("notes").hidden) fillNotes();
}

// open or close the list under the bell
$("bell").onclick = async () => {
  if (!$("notes").hidden) return showNotes(false);
  await updateBell();
  fillNotes();
  showNotes(true);
  const r = $("bell").getBoundingClientRect();
  const width = $("notes").offsetWidth;
  $("notes").style.top = r.bottom + 8 + "px";
  $("notes").style.right =
    Math.max(12, Math.min(innerWidth - r.right, innerWidth - width - 12)) +
    "px";
};

// close it when clicking outside or pressing Escape
document.addEventListener("click", (e) => {
  if (!$("notes").contains(e.target) && !$("bell").contains(e.target))
    showNotes(false);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") showNotes(false);
});

// highlight the person whose notification was clicked
const loadPendingBefore = loadPending;
loadPending = async function () {
  await loadPendingBefore();
  if (!wantedEmail) return;
  const row = [...document.querySelectorAll("#pending tbody tr")].find(
    (tr) => tr.cells[1].textContent === wantedEmail,
  );
  if (!row) return;
  wantedEmail = "";
  row.style.outline = "3px solid var(--hv)";
  row.scrollIntoView({ block: "center" });
  row.querySelector("select").focus();
};

const drawBeforeBell = draw;
draw = function () {
  drawBeforeBell();
  updateBell();
};
setInterval(updateBell, 30000); // check again every 30 seconds

// ---- live "how long ago" on each notification ----
function timeAgo(since) {
  const total = Math.max(0, Math.floor((Date.now() - new Date(since)) / 1000));
  const d = Math.floor(total / 86400);
  const h = Math.floor(total / 3600) % 24;
  const m = Math.floor(total / 60) % 60;
  const s = total % 60;
  if (d) return `${d}d ${h}h ${m}m ${s}s ago`;
  if (h) return `${h}h ${m}m ${s}s ago`;
  if (m) return `${m}m ${s}s ago`;
  return `${s}s ago`;
}

// add the time under each notification
const fillNotesBefore = fillNotes;
fillNotes = function () {
  fillNotesBefore();
  $("notes")
    .querySelectorAll("[data-i]")
    .forEach((b) => {
      const time = document.createElement("small");
      time.dataset.since = waiting[b.dataset.i].waiting_since;
      time.textContent = timeAgo(time.dataset.since);
      time.style.cssText = "display:block;margin-top:4px;color:var(--hv)";
      b.append(time);
    });
};

// count up every second
setInterval(() => {
  document.querySelectorAll("#notes [data-since]").forEach((time) => {
    time.textContent = timeAgo(time.dataset.since);
  });
}, 1000);

// ---- bell icon and pulsing number (the animation is in style.css) ----
$("bell").innerHTML =
  '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9a6 6 0 0112 0c0 6 2 8 2 8H4s2-2 2-8M10 21h4"/></svg><b id="bellCount"></b>';

// hide the yellow circle when there is nothing unread
document.head.insertAdjacentHTML(
  "beforeend",
  "<style>#bellCount:empty { display: none; }</style>",
);

// shake the bell only when there is a number
const showCountBefore = showCount;
showCount = function () {
  showCountBefore();
  $("bell").classList.toggle("has", $("bellCount").textContent !== "");
};

// ---- Projects: saved in Supabase, with live updates ----
D.projects = []; // no more sample projects
let liveUser = null;

async function loadProjects() {
  const { data, error } = await sb
    .from("projects")
    .select("*, project_budgets(amount)")
    .order("id");
  if (error) return toast("Could not load projects: " + error.message, true);
  if (!me) return;

  D.projects = data.map((p) => {
    const b = [p.project_budgets].flat()[0];
    return {
      id: p.id, name: p.name, site: p.site, status: p.status, progress: p.progress,
      budget: b ? "₱" + (b.amount / 1e6).toFixed(1) + "M" : "—",
    };
  });
  if (!GLOBAL.includes(me.role)) me.proj = D.projects.map((p) => p.id);
}

// redraw without wiping what someone is typing
function redraw() {
  const fields = () => [...document.querySelectorAll("#view .fm [name]:not([type=file])")];
  const old = fields();
  const values = old.map((x) => x.value);
  const focus = old.indexOf(document.activeElement);
  draw();
  fields().forEach((x, i) => {
    if (values[i] === undefined) return;
    if (x.tagName === "SELECT" && ![...x.options].some((o) => o.value === values[i])) return;
    x.value = values[i];
  });
  if (focus >= 0) fields()[focus]?.focus();
}

async function refreshProjects() {
  if (!me) return;
  await loadProjects();
  if (me) redraw();
}

// after sign in, load the projects and listen for changes
const drawBeforeProjects = draw;
draw = function () {
  drawBeforeProjects();
  if (!me || me === liveUser) return;
  liveUser = me;
  sb.removeAllChannels();
  const channel = sb.channel("projects-" + Date.now());
  ["projects", "project_budgets", "project_members"].forEach((table) =>
    channel.on("postgres_changes", { event: "*", schema: "public", table }, refreshProjects),
  );
  channel.subscribe();
  refreshProjects();
};

$("loy").addEventListener("click", () => {
  sb.removeAllChannels();
  D.projects = [];
  liveUser = null;
});

// ---- add, update and delete ----
A.pnew = async (_, v) => {
  if (!g("projNew")) return;
  if (!v.name.trim() || !v.site.trim() || !(+v.bud > 0))
    return bad("Enter a name, a site and a budget.");
  const { data, error } = await sb
    .from("projects")
    .insert({ name: v.name.trim(), site: v.site.trim() })
    .select("id")
    .single();
  if (error) return bad(error.message);
  const budget = await sb
    .from("project_budgets")
    .insert({ project_id: data.id, amount: +v.bud * 1e6 });
  if (budget.error) return bad(budget.error.message);
  log("Project created", v.name);
  await loadProjects();
  draw();
};

A.pupd = async (_, v) => {
  if (!g("projUpd")) return;
  if (!v.project || v.pct === "" || !(+v.pct >= 0 && +v.pct <= 100))
    return bad("Choose a project and a progress from 0 to 100.");
  const { data, error } = await sb
    .from("projects")
    .update({ status: v.status, progress: Math.round(+v.pct) })
    .eq("id", v.project)
    .select();
  if (error || !data.length) return bad(error?.message || "You cannot update that project.");
  log("Project updated", data[0].name);
  await loadProjects();
  draw();
};

A.pdel = async (_, v) => {
  if (!g("projNew")) return;
  if (!v.project) return bad("Choose a project.");
  if (ARM !== v.project) {
    ARM = v.project;
    return bad("Select Delete project again to confirm.");
  }
  ARM = "";
  const { data, error } = await sb.from("projects").delete().eq("id", v.project).select();
  if (error || !data.length) return bad(error?.message || "You cannot delete that project.");
  log("Project deleted", data[0].name);
  await loadProjects();
  draw();
};

// ---- admin: give one named person access to a project, or take it away ----
let officers = []; // approved accounts that need project access

function fillOfficers() {
  const html = officers.length
    ? officers
        .map(
          (u) =>
            `<option value="${esc(u.id)}">${esc(u.full_name || u.email)} (${esc(ROLES[u.role] || u.role)})</option>`,
        )
        .join("")
    : '<option value="">No approved officers yet</option>';
  document.querySelectorAll('#view .fm select[name="user"]').forEach((s) => {
    const keep = s.value;
    s.innerHTML = html;
    if (keep) s.value = keep;
  });
}

async function loadOfficers() {
  if (!document.querySelector('#view .fm select[name="user"]')) return;
  const { data, error } = await sb.rpc("list_officers");
  if (error) return toast("Could not load officers: " + error.message, true);
  officers = data;
  fillOfficers();
}

const drawBeforeOfficers = draw;
draw = function () {
  drawBeforeOfficers();
  fillOfficers(); // right away from the last list, so a redraw keeps the choice
  loadOfficers();
};

async function projectAccess(rpcName, v, doneText, nothingText) {
  if (!g("assignPM")) return;
  const u = officers.find((x) => x.id === v.user);
  if (!u || !D.projects.some((p) => p.id === v.project))
    return bad("Choose a project and an officer.");
  const { data, error } = await sb.rpc(rpcName, { p_project: v.project, p_user: u.id });
  if (error) return bad(error.message);
  if (!data) return bad((u.full_name || u.email) + nothingText);
  log(doneText, (u.full_name || u.email) + " – " + pn(v.project));
  await loadProjects();
  draw();
}
A.pmgr = (_, v) =>
  projectAccess("assign_to_project", v, "Officer assigned", " already has access to that project.");
A.pmrem = (_, v) =>
  projectAccess("remove_from_project", v, "Officer removed", " did not have access to that project.");
