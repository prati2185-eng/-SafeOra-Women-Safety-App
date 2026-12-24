
const $ = id => document.getElementById(id);

let user = null;
let page = "Dashboard";
let trackingId = null;
let trackingJourney = null;
let lastLocation = null;
let pendingSOS = null;
let sendingSOS = false;
let sosTimer = null;
let sosType = "sos";
let pollTimer = null;
let alarm = null;
let shakeEnabled = false;
let lastShake = 0;
let secretPin = "";
let recorder = null;
let recordingStream = null;
let recordingBlob = null;
let recordingTimer = null;

const escape = value =>
    String(value ?? "").replace(
        /[&<>"']/g,
        ch => ({
            "&":"&amp;",
            "<":"&lt;",
            ">":"&gt;",
            '"':"&quot;",
            "'":"&#39;"
        })[ch]
    );

const roleNames = {
    user:"Women / Student",
    guardian:"Guardian",
    admin:"Administrator",
    security:"College Security",
    warden:"Hostel Warden",
    ngo:"NGO Support"
};

const menus = {
    user:[
        "Dashboard",
        "Guardians",
        "Live Location",
        "Safe Journey",
        "SOS History",
        "Smartwatch",
        "Safety Tools",
        "Incident Reports",
        "Evidence Vault",
        "Nearby Help",
        "Safety Assistant",
        "Settings"
    ],

    guardian:[
        "Dashboard",
        "Invitations",
        "Emergency Alerts",
        "Live Journeys",
        "Settings"
    ],

    admin:[
        "Dashboard",
        "User Management",
        "Analytics",
        "Settings"
    ],

    security:["Dashboard","Assigned Reports","Settings"],
    warden:["Dashboard","Assigned Reports","Settings"],
    ngo:["Dashboard","Assigned Reports","Settings"]
};

const translations = {
    mr:{
        Dashboard:"डॅशबोर्ड",
        Guardians:"विश्वासू संपर्क",
        "Live Location":"थेट स्थान",
        "Safe Journey":"सुरक्षित प्रवास",
        Smartwatch:"स्मार्टवॉच",
        Settings:"सेटिंग्ज"
    },

    hi:{
        Dashboard:"डैशबोर्ड",
        Guardians:"विश्वसनीय संपर्क",
        "Live Location":"लाइव लोकेशन",
        "Safe Journey":"सुरक्षित यात्रा",
        Smartwatch:"स्मार्टवॉच",
        Settings:"सेटिंग्स"
    }
};

const label = text =>
    translations[user?.language]?.[text] || text;

// BACKEND CONNECTION

async function api(url,method="GET",body={}) {
    const options = {
        method,
        credentials:"same-origin",
        headers:{
            "Content-Type":"application/json"
        }
    };

    if (method !== "GET") {
        options.body = JSON.stringify(body);
    }

    const response = await fetch("/api"+url,options);
    const data = await response.json();

    if (!response.ok) {
        throw new Error(data.error || "Request failed");
    }

    return data;
}

function message(text,error=false) {
    const target = user
        ? $("statusMessage")
        : $("authMessage");

    target.textContent = text;
    target.classList.toggle("error",error);
}

function networkStatus() {
    $("networkStatus").textContent =
        navigator.onLine ? "Network available" : "Offline";
}

window.addEventListener("online",networkStatus);
window.addEventListener("offline",networkStatus);

function date(value) {
    return value
        ? new Date(value).toLocaleString()
        : "Not available";
}

function mapLink(lat,lng) {
    if (
        lat === null || lng === null ||
        !Number.isFinite(Number(lat)) ||
        !Number.isFinite(Number(lng))
    ) {
        return "Location unavailable";
    }

    return `
        <a target="_blank" rel="noopener noreferrer"
           href="https://maps.google.com/?q=${Number(lat)},${Number(lng)}">
            View Location
        </a>
    `;
}

// REUSABLE UI COMPONENTS

function button(text,action,id="",style="secondary") {
    return `
        <button type="button"
                class="${style}"
                data-action="${escape(action)}"
                data-id="${escape(id)}">
            ${escape(text)}
        </button>
    `;
}

function card(title,content) {
    return `
        <section class="card">
            <h3>${escape(title)}</h3>
            ${content}
        </section>
    `;
}

function feature(title,description,target) {
    return `
        <button type="button" class="feature"
                data-page="${escape(target)}">
            ${escape(title)}
            <span>${escape(description)}</span>
        </button>
    `;
}

function record(title,content,actions="") {
    return `
        <div class="record">
            <strong>${escape(title)}</strong>
            ${content}
            <div class="actions">${actions}</div>
        </div>
    `;
}

function empty(content) {
    return content || "<p>No records available.</p>";
}

function renderNav() {
    $("navigation").innerHTML = menus[user.role]
        .map(name => `
        <button type="button"
                class="nav-button ${page===name?"active":""}"
                data-page="${escape(name)}">
            ${escape(label(name))}
        </button>
    `).join("");
}

function authTab(register=false) {
    $("registerForm").hidden = !register;
    $("loginForm").hidden = register;
    $("authTitle").textContent = register
        ? "Create Safeora Account"
        : "Welcome to Safeora";
}

async function enterApp() {
    user = await api("/me");

    $("authPage").hidden = true;
    $("application").hidden = false;

    $("profileInfo").textContent =
        user.name + " | " + roleNames[user.role];

    networkStatus();
    await showPage("Dashboard");

    clearInterval(pollTimer);

    pollTimer = setInterval(async () => {
        if (
            user?.role === "guardian" &&
            ["Dashboard","Emergency Alerts","Live Journeys"]
                .includes(page)
        ) {
            try {
                await showPage(page);
            } catch {
                message("Unable to refresh alerts",true);
            }
        }
    },10000);
}

// DASHBOARD AND PAGES

async function showPage(target) {
    if (!user || !menus[user.role].includes(target)) return;

    if (page === "Evidence Vault" && target !== page) {
        stopRecording();
    }

    page = target;
    $("pageTitle").textContent = label(page);

    renderNav();

    let html = "";

    // USER DASHBOARD

    if (page === "Dashboard" && user.role === "user") {
        html = `
            <div class="hero">
                <h1>Welcome, ${escape(user.name)}</h1>
                <p>A Circle of Safety Around You.</p>
            </div>

            <section class="card sos-card">

                <h2>Emergency Assistance</h2>

                <p>Alert your accepted Safeora guardians.</p>

                <button class="sos" data-action="sos">
                    SOS
                    <small>TAP FOR HELP</small>
                </button>

                <div class="actions">
                    ${button("Silent SOS","silent")}
                    ${button("I'm Safe","safe","","success")}
                    ${button("Test SOS","test-sos")}
                    ${button("Retry SOS","retry")}
                </div>

                <p class="muted">
                    In-app alerts do not automatically contact police
                    or send SMS.
                </p>
            </section>

            <div class="grid">
                ${feature("Live Location",
                    "GPS and manual SMS","Live Location")}

                ${feature("Guardians",
                    "Trusted emergency contacts","Guardians")}

                ${feature("Smartwatch",
                    "Wear OS SOS connection","Smartwatch")}

                ${feature("Safe Journey",
                    "Journey monitoring and cab scanner","Safe Journey")}

                ${feature("Safety Tools",
                    "Fake call, alarm and voice SOS","Safety Tools")}

                ${feature("Campus & Hostel",
                    "Report incidents to selected staff","Incident Reports")}

                ${feature("Evidence Vault",
                    "Encrypted evidence storage","Evidence Vault")}

                ${feature("Nearby Help",
                    "Find emergency services","Nearby Help")}

                ${feature("Safety Assistant",
                    "General safety guidance","Safety Assistant")}

                ${feature("SOS History",
                    "Emergency alert history","SOS History")}
            </div>
        `;
    }

    // GUARDIAN INVITATIONS

    if (page === "Guardians") {
        const contacts = await api("/contacts");

        html = card("Add Trusted Guardian",`
            <form id="contactForm">
                <label>Guardian registered email</label>
                <input name="email" type="email" required>

                <label>Priority (1 = first)</label>
                <input name="priority" type="number"
                       min="1" max="10" value="1" required>

                <button>Invite Guardian</button>
            </form>
        `) + card("Trusted Contacts",empty(
            contacts.map(c => record(c.name,`
                <p>${escape(c.email)}</p>
                <p>Priority: ${escape(c.priority)}</p>
                <span class="badge">
                    ${c.accepted?"Accepted":"Pending"}
                </span>
            `,button("Remove","remove-contact",c.id,"danger")))
            .join("")
        ));
    }

    if (page === "Invitations") {
        const invitations = await api("/invitations");

        html = card("Guardian Invitations",empty(
            invitations.map(c => record(c.name,`
                <p>
                    ${c.accepted?"Authorized":"Waiting for acceptance"}
                </p>
            `,`
                ${!c.accepted
                    ? button("Accept","accept-contact",c.id,"success")
                    : ""}
                ${button("Remove","remove-contact",c.id,"danger")}
            `)).join("")
        ));
    }

    // SOS HISTORY

    if (page === "SOS History") {
        const alerts = await api("/alerts");

        html = card("Emergency Alert History",empty(
            alerts.map(a => record(
                `${a.type.toUpperCase()} - ${a.status}`,
                `
                <p>${escape(date(a.created_at))}</p>
                <p>Guardian portals notified: ${escape(a.available)}</p>
                <p>Acknowledgements: ${escape(a.acknowledgements)}</p>
                <p>${mapLink(a.latitude,a.longitude)}</p>
                `
            )).join("")
        ));
    }

    // GUARDIAN DASHBOARD

    if (
        user.role === "guardian" &&
        ["Dashboard","Emergency Alerts"].includes(page)
    ) {
        const alerts = await api("/guardian/alerts");

        html = `
            <div class="hero">
                <h1>Guardian Dashboard</h1>
                <p>Support your authorized trusted people.</p>
            </div>
        ` + card("Emergency Alerts",empty(
            alerts.map(a => record(a.name,`
                <p>${escape(a.type)} - ${escape(a.status)}</p>
                <p>${escape(date(a.created_at))}</p>
                <p>${mapLink(a.latitude,a.longitude)}</p>
                <p>GPS recorded: ${escape(date(a.location_time))}</p>
                <p>
                    ${a.acknowledged_at
                        ?"Acknowledged":"Awaiting acknowledgement"}
                </p>
            `,a.status==="active" && !a.acknowledged_at
                ? button("Acknowledge","ack",a.id,"success")
                : ""
            )).join("")
        ));
    }

    // LIVE GPS LOCATION

    if (page === "Live Location") {
        html = card("Current GPS Location",`
            ${button("Get Current Location","location")}

            <div id="locationResult"></div>

            <h3 style="margin-top:25px">Emergency SMS</h3>

            <label>Trusted contact number</label>
            <input id="smsNumber" type="tel"
                   placeholder="+91...">

            ${button("Open SMS App","sms")}

            <p class="muted">
                The SMS opens in your phone's messaging app.
                You must press Send yourself.
            </p>
        `);
    }

    // SAFE JOURNEY AND CAB SCANNER

    if (page === "Safe Journey") {
        const journeys = await api("/journeys");

        html = card("Start Safe Journey",`
            <form id="journeyForm">
                <label>Destination</label>
                <input name="destination" required>

                <label>Travel Mode</label>
                <select name="mode">
                    <option>Walking</option>
                    <option>Cab</option>
                    <option>Auto-rickshaw</option>
                    <option>Bus</option>
                    <option>Train</option>
                    <option>Night Journey</option>
                    <option>Hostel Return</option>
                </select>

                <label>Vehicle Registration Number</label>
                <input name="vehicle" id="vehicle">

                <label>Upload Number Plate Photo</label>
                <input type="file" id="plate"
                       accept="image/*">

                ${button("Scan Number Plate","scan")}

                <label>Expected Arrival (minutes)</label>
                <input name="minutes" type="number"
                       min="1" max="720" value="30" required>

                <p>
                    Starting a journey shares its travel details
                    with your accepted guardians.
                </p>

                <label>
                    <input type="checkbox" name="tracking"
                           style="width:auto">
                    Also share live GPS location
                </label>

                <button>Start Journey</button>
            </form>
        `) + card("Journey History",empty(
            journeys.map(j => record(j.destination,`
                <p>${escape(j.travel_mode)}</p>
                <p>Vehicle: ${escape(j.vehicle_number)}</p>
                <p>Deadline: ${escape(date(j.deadline))}</p>
                <span class="badge">${escape(j.status)}</span>
            `,j.status==="active" ? `
                ${button("Resume GPS","resume-gps",j.id)}
                ${button("Arrived Safely","end-journey",j.id,"success")}
                ${button("Cancel Journey","cancel-journey",j.id,"danger")}
            ` : "")).join("")
        ));
    }

    if (page === "Live Journeys") {
        const journeys = await api("/guardian/journeys");

        html = card("Authorized Live Journeys",empty(
            journeys.map(j => record(j.name,`
                <p>Destination: ${escape(j.destination)}</p>
                <p>Vehicle: ${escape(j.vehicle_number)}</p>
                <p>Arrival deadline: ${escape(date(j.deadline))}</p>
                <p>GPS updated: ${escape(date(j.location_time))}</p>
                ${mapLink(j.latitude,j.longitude)}
            `)).join("")
        ));
    }

    // SMARTWATCH

    if (page === "Smartwatch") {
        html = card("Smartwatch Integration",`
            <p>
                Generate a temporary SOS token for your
                Wear OS companion application.
            </p>

            ${button("Generate Watch Token","watch-token")}

            <label>24-hour Connection Token</label>
            <input id="token" readonly
                   placeholder="Generate token first">

            ${button("Revoke Watch Access","watch-revoke","","danger")}

            <p class="muted">
                A token is not proof of a physical watch connection.
                A separate Wear OS application is required.
            </p>
        `);
    }

    // SAFETY TOOLS

    if (page === "Safety Tools") {
        html = card("Emergency Readiness Test",`
            ${button("Run Check","readiness")}
            <div id="readinessResult"></div>
        `) + card("Fake Incoming Call",`
            <input id="caller" value="Family"
                   placeholder="Caller name">

            ${button("Start Fake Call","fake-call")}

            <p class="muted">
                Visual simulation only.
            </p>
        `) + card("Emergency Alarm",`
            <label>Select an alarm audio file you own</label>
            <input id="alarmFile" type="file"
                   accept="audio/*">

            ${button("Play Alarm","play-alarm")}
            ${button("Stop Alarm","stop-alarm")}
        `) + card("Voice and Shake SOS",`
            ${button("Voice SOS","voice")}
            ${button("Enable / Disable Shake SOS","shake")}

            <p class="muted">
                Experimental browser features, not reliable
                background or locked-screen activation.
            </p>
        `) + card("Secret Distress PIN",`
            <form id="setPin">
                <label>Set a session PIN</label>
                <input type="password" name="pin"
                       pattern="[0-9]{4,8}" required>
                <button>Set PIN</button>
            </form>

            <form id="activatePin">
                <label>Enter distress PIN</label>
                <input type="password" name="pin" required>
                <button>Activate Silent SOS</button>
            </form>

            <p class="muted">
                PIN works only during this browser session.
            </p>
        `) + card("Quick Exit",`
            ${button("Close Sensitive Screen","quick-exit")}
            <p class="muted">
                Does not erase your browser history.
            </p>
        `);
    }

    // INCIDENT REPORTS

    if (page === "Incident Reports") {
        const staff = await api("/staff");
        const reports = await api("/reports");

        html = card("Report an Incident",`
            <form id="reportForm">

                <label>Category</label>
                <select name="category">
                    <option>Harassment</option>
                    <option>College Safety</option>
                    <option>Hostel Safety</option>
                    <option>Streetlight Issue</option>
                    <option>Travel Safety</option>
                    <option>Cybercrime</option>
                    <option>Other</option>
                </select>

                <label>Area / Location</label>
                <input name="area">

                <label>Description</label>
                <textarea name="description" required></textarea>

                <label>Share With</label>
                <select name="assigned_to">
                    <option value="">Private Report</option>

                    ${staff.map(s => `
                        <option value="${Number(s.id)}">
                            ${escape(s.name)} -
                            ${escape(roleNames[s.role])}
                        </option>
                    `).join("")}
                </select>

                <button>Submit Report</button>
            </form>
        `) + card("Report History",`
            ${button("Print / Save PDF","print")}

            ${empty(reports.map(r => record(r.category,`
                <p>${escape(r.area)}</p>
                <p>${escape(r.description)}</p>
                <span class="badge">${escape(r.status)}</span>
            `,button("Delete Report","delete-report",r.id,"danger")))
            .join(""))}
        `);
    }

    if (
        ["security","warden","ngo"].includes(user.role) &&
        ["Dashboard","Assigned Reports"].includes(page)
    ) {
        const reports = await api("/reports");

        html = `
            <div class="hero">
                <h1>${escape(roleNames[user.role])} Portal</h1>
                <p>Review assigned safety reports.</p>
            </div>
        ` + card("Assigned Reports",empty(
            reports.map(r => record(r.category,`
                <p>${escape(r.area)}</p>
                <p>${escape(r.description)}</p>
                <span class="badge">${escape(r.status)}</span>
            `,`
                ${button("Review","review-report",r.id)}
                ${button("Resolve","resolve-report",r.id,"success")}
            `)).join("")
        ));
    }

    // EVIDENCE VAULT

    if (page === "Evidence Vault") {
        const files = await api("/evidence");

        html = card("Encrypted Evidence Vault",`
            <form id="evidenceForm">

                <label>Choose Photo, Video, Audio or PDF</label>
                <input type="file" id="evidenceFile" required
                       accept="image/*,audio/*,video/*,.pdf">

                <button>Encrypt and Upload</button>

            </form>

            <div class="actions">
                ${button("Record Audio","record-audio")}
                ${button("Record Video","record-video")}
                ${button("Stop Recording","stop-recording")}
                ${button("Save Recording","save-recording")}
            </div>

            <p id="recordStatus">
                Use recording only with appropriate permission
                and where lawful.
            </p>
        `) + card("Stored Evidence",empty(
            files.map(f => record(f.filename,`
                <p>${escape(date(f.created_at))}</p>
                <small>SHA-256: ${escape(f.sha256)}</small>
            `,`
                <a href="/api/evidence/${Number(f.id)}">
                    Download
                </a>
                ${button("Delete","delete-evidence",f.id,"danger")}
            `)).join("")
        ));
    }

    // NEARBY HELP

    if (page === "Nearby Help") {
        html = card("Emergency Helplines",`
            <p>Emergency response in India: 112</p>
            <a class="call-button" href="tel:112">Call 112</a>
        `) + card("Nearby Services",`
            <div class="record">
                <a href="https://www.google.com/maps/search/police+station/"
                   target="_blank" rel="noopener noreferrer">
                    Find Nearby Police Stations
                </a>
            </div>

            <div class="record">
                <a href="https://www.google.com/maps/search/hospital/"
                   target="_blank" rel="noopener noreferrer">
                    Find Nearby Hospitals
                </a>
            </div>

            <div class="record">
                <a href="https://cybercrime.gov.in/"
                   target="_blank" rel="noopener noreferrer">
                    Cybercrime Reporting
                </a>
            </div>

            <div class="record">
                <a href="https://112.gov.in/"
                   target="_blank" rel="noopener noreferrer">
                    Official Emergency Services
                </a>
            </div>
        `);
    }

    // SAFETY ASSISTANT

    if (page === "Safety Assistant") {
        html = card("Safety Guidance Assistant",`
            <p class="muted">
                Rule-based guidance, not an AI prediction system.
            </p>

            <form id="assistantForm">
                <label>Select Concern</label>
                <select name="topic">
                    <option value="danger">Immediate Danger</option>
                    <option value="travel">Travel Safety</option>
                    <option value="online">Online Safety</option>
                    <option value="privacy">Location Privacy</option>
                </select>

                <button>Get Guidance</button>
            </form>

            <div id="assistantResult"></div>
        `);
    }

    // ADMIN DASHBOARD

    if (
        user.role === "admin" &&
        ["Dashboard","Analytics"].includes(page)
    ) {
        const stats = await api("/admin/stats");

        html = `
            <div class="hero">
                <h1>Administrator Dashboard</h1>
                <p>Safeora system overview.</p>
            </div>

            <div class="grid">

                ${card("Registered Users",
                    `<div class="stat">${Number(stats.users)}</div>`)}

                ${card("Emergency Alerts",
                    `<div class="stat">${Number(stats.alerts)}</div>`)}

                ${card("Incident Reports",
                    `<div class="stat">${Number(stats.reports)}</div>`)}

            </div>
        `;
    }

    if (page === "User Management") {
        const users = await api("/admin/users");

        html = card("Manage Accounts",`
            <div class="table-wrap">
                <table>
                    <thead>
                        <tr>
                            <th>Name</th>
                            <th>Email</th>
                            <th>Role</th>
                            <th>Action</th>
                        </tr>
                    </thead>

                    <tbody>
                        ${users.map(u => `
                            <tr>
                                <td>${escape(u.name)}</td>
                                <td>${escape(u.email)}</td>
                                <td>${escape(roleNames[u.role])}</td>
                                <td>
                                    ${u.role==="guardian"
                                        ?button("Assign Staff","staff-role",u.id)
                                        :"—"}
                                </td>
                            </tr>
                        `).join("")}
                    </tbody>
                </table>
            </div>
        `);
    }

    // SETTINGS

    if (page === "Settings") {
        const logs = await api("/audit");

        html = card("My Profile",`
            <p><strong>${escape(user.name)}</strong></p>
            <p>${escape(user.email)}</p>
            <p>${escape(roleNames[user.role])}</p>

            <form id="languageForm">
                <label>Navigation Language</label>
                <select name="language">
                    <option value="en">English</option>
                    <option value="mr">Marathi</option>
                    <option value="hi">Hindi</option>
                </select>

                <button>Save Language</button>
            </form>
        `) + card("Change Password",`
            <form id="passwordForm">
                <label>Current Password</label>
                <input name="oldPassword"
                       type="password" required>

                <label>New Password</label>
                <input name="newPassword"
                       type="password" minlength="10" required>

                <button>Change Password</button>
            </form>
        `) + card("Privacy Activity",empty(
            logs.map(a => record(
                a.action,
                `<p>${escape(date(a.created_at))}</p>`
            )).join("")
        ));
    }

    if (page === target) {
        $("view").innerHTML = html;
    }
}

// GPS FUNCTIONS

function getLocation() {
    return new Promise(resolve => {
        if (!navigator.geolocation) {
            resolve(null);
            return;
        }

        navigator.geolocation.getCurrentPosition(
            position => {
                lastLocation = position;
                resolve(position);
            },
            () => resolve(null),
            {
                timeout:6000,
                enableHighAccuracy:true,
                maximumAge:0
            }
        );
    });
}

function positionData(position) {
    return position ? {
        latitude:position.coords.latitude,
        longitude:position.coords.longitude
    } : {};
}

async function displayLocation() {
    const position = await getLocation();

    if (!$("locationResult")) return;

    if (!position) {
        $("locationResult").textContent =
            "GPS unavailable or permission denied";
        return;
    }

    const lat = position.coords.latitude;
    const lng = position.coords.longitude;

    $("locationResult").innerHTML = `
        <div class="record">
            <p>Latitude: ${lat.toFixed(6)}</p>
            <p>Longitude: ${lng.toFixed(6)}</p>

            <p>GPS accuracy:
                ${Math.round(position.coords.accuracy)} metres
            </p>

            ${mapLink(lat,lng)}
        </div>
    `;
}

// SOS FUNCTIONS

function beginSOS(type="sos") {
    if (sendingSOS || $("sosDialog").open) return;

    sosType = type;

    let seconds = 3;

    $("countdown").textContent = seconds;
    $("sosDialog").showModal();

    sosTimer = setInterval(() => {
        seconds--;

        $("countdown").textContent = seconds;

        if (seconds <= 0) finishSOS(true);
    },1000);
}

function finishSOS(send) {
    clearInterval(sosTimer);
    sosTimer = null;

    if ($("sosDialog").open) {
        $("sosDialog").close();
    }

    if (send) {
        sendSOS(sosType);
    } else {
        message("SOS cancelled");
    }
}

$("sosDialog").addEventListener("cancel",e => {
    e.preventDefault();
    finishSOS(false);
});

async function sendSOS(type="sos",retry=false) {
    if (sendingSOS || user?.role !== "user") return;

    if (!retry) {
        pendingSOS = {
            id:crypto.randomUUID(),
            type
        };
    }

    if (!pendingSOS) {
        message("No pending SOS alert");
        return;
    }

    sendingSOS = true;

    try {
        message("Preparing emergency alert...");

        const position = await getLocation();

        const result = await api("/sos","POST",{
            ...pendingSOS,
            ...positionData(position)
        });

        pendingSOS = null;

        message(
            result.message +
            ". SMS and emergency services were not contacted."
        );

        if (navigator.vibrate) {
            navigator.vibrate(150);
        }

    } catch {
        message(
            "SOS delivery unconfirmed. Retry after reconnection or use Call 112.",
            true
        );
    } finally {
        sendingSOS = false;
    }
}

function sendSMS() {
    const phone = $("smsNumber").value.trim();

    if (!/^\+?[0-9]{10,15}$/.test(phone)) {
        throw new Error("Enter a valid phone number");
    }

    let text = "I need assistance. Please contact me.";

    if (lastLocation) {
        const lat = lastLocation.coords.latitude;
        const lng = lastLocation.coords.longitude;

        text += ` Last known location: https://maps.google.com/?q=${lat},${lng}`;
        text += ` Recorded: ${date(lastLocation.timestamp)}`;
    }

    const separator = /iPhone|iPad/i.test(navigator.userAgent)
        ? "&" : "?";

    location.href =
        `sms:${phone}${separator}body=${encodeURIComponent(text)}`;
}

// LIVE JOURNEY

function stopTracking() {
    if (trackingId !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(trackingId);
    }

    trackingId = null;
    trackingJourney = null;
}

function startTracking(id) {
    stopTracking();

    if (!navigator.geolocation) {
        message("GPS unavailable",true);
        return;
    }

    trackingJourney = String(id);

    let previous = 0;

    trackingId = navigator.geolocation.watchPosition(
        async position => {
            if (Date.now()-previous < 5000) return;

            previous = Date.now();
            lastLocation = position;

            try {
                await api(
                    `/journeys/${id}/location`,
                    "POST",
                    positionData(position)
                );

                message("Live journey location updated");

            } catch {
                message(
                    "Location update failed or journey expired",
                    true
                );
            }
        },

        () => message(
            "GPS permission denied or connection unavailable",
            true
        ),

        {
            enableHighAccuracy:true,
            timeout:15000,
            maximumAge:5000
        }
    );
}

// ALARM AND VOICE SOS

function stopAlarm() {
    if (alarm) {
        alarm.pause();
        URL.revokeObjectURL(alarm.src);
        alarm = null;
    }
}

async function playAlarm() {
    const file = $("alarmFile").files[0];

    if (!file) {
        throw new Error("Choose an alarm audio file first");
    }

    stopAlarm();

    alarm = new Audio(URL.createObjectURL(file));
    alarm.loop = true;

    try {
        await alarm.play();
    } catch (error) {
        stopAlarm();
        throw error;
    }
}

function voiceSOS() {
    const Recognition =
        window.SpeechRecognition ||
        window.webkitSpeechRecognition;

    if (!Recognition) {
        throw new Error("Voice recognition not supported");
    }

    const recognition = new Recognition();

    recognition.lang = {
        en:"en-IN",
        mr:"mr-IN",
        hi:"hi-IN"
    }[user.language] || "en-IN";

    recognition.onresult = event => {
        const text =
            event.results[0][0].transcript.toLowerCase();

        if (
            text.includes("help me") ||
            text.includes("sos") ||
            text.includes("मदत करा") ||
            text.includes("मदद करो")
        ) {
            beginSOS("voice");
        } else {
            message("Emergency phrase not recognized");
        }
    };

    recognition.onerror = () =>
        message("Voice recognition failed",true);

    recognition.start();

    message("Listening for an emergency phrase...");
}

function motionHandler(event) {
    const a = event.accelerationIncludingGravity;

    if (!a || a.x === null ||
        a.y === null || a.z === null) return;

    if (Math.hypot(a.x,a.y,a.z)>25) {
        const now = Date.now();
        const elapsed = now-lastShake;

        if (elapsed>250 && elapsed<1300) {
            lastShake = 0;
            beginSOS("shake");
        } else if (elapsed>250) {
            lastShake = now;
        }
    }
}

async function shakeSOS() {
    if (!window.DeviceMotionEvent) {
        throw new Error("Motion sensors unavailable");
    }

    if (shakeEnabled) {
        window.removeEventListener(
            "devicemotion",motionHandler
        );

        shakeEnabled = false;
        message("Shake SOS disabled");
        return;
    }

    if (typeof DeviceMotionEvent.requestPermission === "function") {
        const permission =
            await DeviceMotionEvent.requestPermission();

        if (permission !== "granted") {
            throw new Error("Motion permission denied");
        }
    }

    window.addEventListener(
        "devicemotion",motionHandler
    );

    shakeEnabled = true;

    message("Experimental shake SOS enabled in this tab");
}

// EMERGENCY READINESS CHECK

async function readiness() {
    const contacts = await api("/contacts");
    const position = await getLocation();

    let battery = "Unavailable";

    try {
        if (navigator.getBattery) {
            const b = await navigator.getBattery();
            battery = Math.round(b.level*100)+"%";
        }
    } catch {}

    const target = $("readinessResult");

    if (!target) return;

    target.innerHTML = `
        <div class="record">
            <p>Backend: Connected</p>

            <p>Network:
                ${navigator.onLine?"Available":"Offline"}
            </p>

            <p>GPS:
                ${position?"Available":"Unavailable"}
            </p>

            <p>Accepted Guardians:
                ${contacts.filter(c=>c.accepted).length}
            </p>

            <p>Battery: ${escape(battery)}</p>

            <p>Automatic SMS: Not configured</p>

            <p>Watch Connection: Not verified</p>
        </div>
    `;
}

// FILE UPLOAD AND RECORDING

function base64(file) {
    return new Promise((resolve,reject) => {
        const reader = new FileReader();

        reader.onload = () =>
            resolve(String(reader.result).split(",")[1]);

        reader.onerror = reject;
        reader.readAsDataURL(file);
    });
}

async function uploadEvidence(file) {
    if (!file || file.size>8*1024*1024) {
        throw new Error("Select a file under 8 MB");
    }

    await api("/evidence","POST",{
        filename:file.name,
        mime:file.type.split(";")[0],
        data:await base64(file)
    });

    message("Evidence encrypted and saved");

    await showPage("Evidence Vault");
}

async function startRecording(video=false) {
    if (recorder?.state === "recording") return;

    if (!navigator.mediaDevices?.getUserMedia ||
        !window.MediaRecorder) {
        throw new Error("Recording is not supported");
    }

    recordingStream =
        await navigator.mediaDevices.getUserMedia({
            audio:true,
            video
        });

    const stream = recordingStream;
    const chunks = [];

    try {
        recorder = new MediaRecorder(stream);
    } catch (error) {
        stream.getTracks().forEach(t=>t.stop());
        throw error;
    }

    const activeRecorder = recorder;

    recordingBlob = null;

    recorder.ondataavailable = event => {
        if (event.data.size) chunks.push(event.data);
    };

    recorder.onstop = () => {
        recordingBlob = new Blob(chunks,{
            type:activeRecorder.mimeType.split(";")[0]
        });

        stream.getTracks().forEach(t=>t.stop());

        if ($("recordStatus")) {
            $("recordStatus").textContent =
                "Recording ready. Select Save Recording.";
        }
    };

    recorder.start();

    $("recordStatus").textContent = "Recording...";

    recordingTimer = setTimeout(stopRecording,30000);
}

function stopRecording() {
    clearTimeout(recordingTimer);

    if (recorder?.state === "recording") {
        recorder.stop();
    }
}

// HANDLE FORMS

document.addEventListener("submit",async event => {
    event.preventDefault();

    const form = event.target;
    const data = Object.fromEntries(new FormData(form));
    const submit = form.querySelector("button:not([type=button])");

    if (submit) submit.disabled = true;

    try {

        switch(form.id) {

            case "loginForm":
                await api("/login","POST",data);
                form.reset();
                await enterApp();
                message("Login successful");
                break;

            case "registerForm":
                await api("/register","POST",data);
                form.reset();
                authTab(false);
                message("Account created. Please login.");
                break;

            case "contactForm":
                await api("/contacts","POST",data);
                message("Guardian invitation created");
                await showPage("Guardians");
                break;

            case "journeyForm": {
                const result = await api("/journeys","POST",data);

                if (data.tracking) {
                    startTracking(result.id);
                }

                message("Journey and safety timer started");
                await showPage("Safe Journey");
                break;
            }

            case "reportForm":
                await api("/reports","POST",data);
                message("Report saved");
                await showPage("Incident Reports");
                break;

            case "evidenceForm":
                await uploadEvidence(
                    $("evidenceFile").files[0]
                );
                break;

            case "setPin":
                secretPin = String(data.pin);
                form.reset();
                message("Session distress PIN saved");
                break;

            case "activatePin":
                if (!secretPin || secretPin !== data.pin) {
                    throw new Error("Invalid PIN");
                }
                form.reset();
                await sendSOS("silent");
                break;

            case "languageForm":
                await api("/language","PATCH",data);
                user = await api("/me");
                message("Navigation language updated");
                await showPage("Settings");
                break;

            case "passwordForm":
                await api("/password","POST",data);
                form.reset();
                message("Password changed");
                break;

            case "assistantForm": {
                const replies = {
                    danger:
                        "If you are in immediate danger, call 112 when you can safely do so. Contact trusted people.",

                    travel:
                        "Share verified travel details and your journey with a trusted person.",

                    online:
                        "Do not share OTPs or passwords. Preserve relevant evidence and use the official reporting portal.",

                    privacy:
                        "Share your location only with trusted contacts. Revoke access when no longer needed."
                };

                $("assistantResult").textContent =
                    replies[data.topic];

                break;
            }
        }

    } catch(error) {
        message(error.message,true);
    } finally {
        if (submit) submit.disabled = false;
    }
});

// HANDLE BUTTONS

document.addEventListener("click",async event => {
    const element = event.target.closest(
        "[data-action],[data-page]"
    );

    if (!element) return;

    event.preventDefault();

    try {

        if (element.dataset.page) {
            await showPage(element.dataset.page);
            return;
        }

        const action = element.dataset.action;
        const id = element.dataset.id;

        switch(action) {

            case "login-tab":
                authTab(false);
                break;

            case "register-tab":
                authTab(true);
                break;

            case "logout":
                await api("/logout","POST");

                stopTracking();
                stopRecording();
                stopAlarm();

                clearInterval(pollTimer);
                clearInterval(sosTimer);

                window.removeEventListener(
                    "devicemotion",motionHandler
                );

                user = null;
                secretPin = "";
                pendingSOS = null;

                location.reload();
                break;

            case "sos":
                beginSOS();
                break;

            case "silent":
                await sendSOS("silent");
                break;

            case "send-now":
                finishSOS(true);
                break;

            case "cancel-sos":
                finishSOS(false);
                break;

            case "retry":
                await sendSOS("sos",true);
                break;

            case "test-sos":
                message(
                    "TEST ONLY: SOS interface works. No alert sent."
                );
                break;

            case "safe":
                if (sendingSOS) {
                    throw new Error("Wait for pending SOS request");
                }

                if (confirm("End active alerts and journeys?")) {
                    await api("/safe","POST");

                    pendingSOS = null;
                    stopTracking();

                    message(
                        "Safety confirmed. Location sharing ended."
                    );
                }
                break;

            case "location":
                await displayLocation();
                break;

            case "sms":
                sendSMS();
                break;

            case "accept-contact":
                await api(`/invitations/${id}`,"POST");
                await showPage(page);
                break;

            case "remove-contact":
                if (confirm("Remove guardian access?")) {
                    await api(`/contacts/${id}`,"DELETE");
                    await showPage(page);
                }
                break;

            case "ack":
                await api(
                    `/guardian/alerts/${id}/ack`,"POST"
                );

                message("Alert acknowledged");
                await showPage(page);
                break;

            case "resume-gps":
                if (confirm("Share GPS with accepted guardians?")) {
                    startTracking(id);
                }
                break;

            case "end-journey":
            case "cancel-journey":
                await api(`/journeys/${id}/end`,"POST",{
                    status:action==="end-journey"
                        ?"completed":"cancelled"
                });

                if (trackingJourney===String(id)) {
                    stopTracking();
                }

                message("Journey ended");
                await showPage(page);
                break;

            case "scan": {
                const file = $("plate").files[0];

                if (!file || file.size>4*1024*1024) {
                    throw new Error("Select an image under 4 MB");
                }

                message("Scanning number plate...");

                const result = await api("/ocr","POST",{
                    data:await base64(file)
                });

                if ($("vehicle")) {
                    $("vehicle").value = result.text;
                }

                message("Check and correct the detected number");
                break;
            }

            case "watch-token": {
                const result = await api("/watch/token","POST");
                $("token").value = result.token;
                message("24-hour watch token created");
                break;
            }

            case "watch-revoke":
                await api("/watch/token","DELETE");
                $("token").value = "";
                message("Watch access revoked");
                break;

            case "readiness":
                await readiness();
                break;

            case "fake-call":
                $("fakeName").textContent =
                    $("caller").value || "Family";

                $("fakeStatus").textContent =
                    "Simulated incoming call";

                $("fakeCallDialog").showModal();
                break;

            case "accept-fake":
                $("fakeStatus").textContent =
                    "Simulated call in progress";
                break;

            case "end-fake":
                $("fakeCallDialog").close();
                break;

            case "play-alarm":
                await playAlarm();
                break;

            case "stop-alarm":
                stopAlarm();
                break;

            case "voice":
                voiceSOS();
                break;

            case "shake":
                await shakeSOS();
                break;

            case "quick-exit":
                stopTracking();
                stopRecording();
                stopAlarm();
                location.replace("about:blank");
                break;

            case "review-report":
            case "resolve-report":
                await api(`/reports/${id}`,"PATCH",{
                    status:action==="resolve-report"
                        ?"resolved":"reviewing"
                });

                await showPage(page);
                break;

            case "delete-report":
                if (confirm("Delete incident report?")) {
                    await api(`/reports/${id}`,"DELETE");
                    await showPage(page);
                }
                break;

            case "delete-evidence":
                if (confirm("Permanently delete evidence?")) {
                    await api(`/evidence/${id}`,"DELETE");
                    await showPage(page);
                }
                break;

            case "record-audio":
                await startRecording(false);
                break;

            case "record-video":
                await startRecording(true);
                break;

            case "stop-recording":
                stopRecording();
                break;

            case "save-recording": {
                if (!recordingBlob) {
                    throw new Error("Record audio or video first");
                }

                const mime = recordingBlob.type;

                const extension = mime.includes("mp4")
                    ?"mp4":mime.includes("ogg")?"ogg":"webm";

                await uploadEvidence(new File(
                    [recordingBlob],
                    `recording-${Date.now()}.${extension}`,
                    {type:mime}
                ));

                recordingBlob = null;
                break;
            }

            case "staff-role": {
                const role = prompt(
                    "Enter security, warden or ngo"
                );

                if (role) {
                    await api(
                        `/admin/users/${id}/role`,
                        "PATCH",{role}
                    );

                    message("Staff role assigned");
                    await showPage(page);
                }
                break;
            }

            case "print":
                window.print();
                break;
        }

    } catch(error) {
        message(error.message,true);
    }
});

// APPLICATION STARTUP

async function initialize() {
    try {
        await enterApp();
    } catch {
        user = null;

        $("authPage").hidden = false;
        $("application").hidden = true;
    }
}

initialize();