
require("dotenv").config();

const express = require("express");
const mysql = require("mysql2");
const bcrypt = require("bcryptjs");
const session = require("express-session");
const { rateLimit } = require("express-rate-limit");
const crypto = require("crypto");
const path = require("path");
const { createWorker } = require("tesseract.js");

const app = express();
const PORT = Number(process.env.PORT || 3000);

const vaultKey = Buffer.from(
    process.env.VAULT_KEY || "", "hex"
);

if (
    vaultKey.length !== 32 ||
    !process.env.SESSION_SECRET ||
    process.env.SESSION_SECRET.length < 32
) {
    throw new Error("Configure SESSION_SECRET and VAULT_KEY in .env");
}

// DATABASE CONNECTION

const pool = mysql.createPool({
    host: "127.0.0.1",
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    connectionLimit: 10,
    timezone: "Z",
    allowPublicKeyRetrieval: true
});

pool.on("connection", connection => {
    connection.query("SET time_zone = '+00:00'");
});

const db = pool.promise();

async function sql(statement, values = [], connection = db) {
    const [result] = await connection.execute(statement, values);
    return result;
}

function fail(message, status = 400) {
    const error = new Error(message);
    error.status = status;
    throw error;
}

const clean = (value, max = 200) =>
    String(value || "").trim().slice(0, max);

const hash = value =>
    crypto.createHash("sha256").update(value).digest("hex");

async function transaction(work) {
    const connection = await db.getConnection();

    try {
        await connection.beginTransaction();
        const result = await work(connection);
        await connection.commit();
        return result;
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
}

app.disable("x-powered-by");

app.use(express.json({ limit: "12mb" }));

app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");

    if (req.path.startsWith("/api/")) {
        res.setHeader("Cache-Control", "no-store");
    }

    if (
        !["GET", "HEAD", "OPTIONS"].includes(req.method) &&
        req.headers.origin &&
        req.headers.origin !== process.env.APP_ORIGIN
    ) {
        return res.status(403).json({
            error: "Invalid request origin"
        });
    }

    next();
});

app.use(session({
    name: "safeora.sid",
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        sameSite: "strict",
        maxAge: 8 * 60 * 60 * 1000
    }
}));

app.use(express.static(path.join(__dirname, "public")));

const loginLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30
});

// AUTHENTICATION

async function auth(req, res, next) {
    if (!req.session.userId) {
        return res.status(401).json({
            error: "Please login first"
        });
    }

    const [user] = await sql(
        `SELECT id,name,email,phone,role,language
         FROM users WHERE id=?`,
        [req.session.userId]
    );

    if (!user) {
        return res.status(401).json({
            error: "Account not found"
        });
    }

    req.user = user;
    next();
}

function permit(...roles) {
    return (req, res, next) => {
        if (!roles.includes(req.user.role)) {
            return res.status(403).json({
                error: "Permission denied"
            });
        }
        next();
    };
}

async function audit(userId, action) {
    await sql(
        "INSERT INTO audit_logs(user_id,action) VALUES(?,?)",
        [userId, action]
    );
}

app.post("/api/register", loginLimit, async (req, res) => {
    const name = clean(req.body.name, 100);
    const email = clean(req.body.email, 150).toLowerCase();
    const phone = clean(req.body.phone, 20);
    const password = String(req.body.password || "");

    const role = req.body.role === "guardian"
        ? "guardian" : "user";

    if (
        !name ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
        password.length < 10 ||
        Buffer.byteLength(password) > 72
    ) {
        fail("Enter valid details and a password of 10–72 bytes.");
    }

    if (phone && !/^\+?[0-9]{10,15}$/.test(phone)) {
        fail("Enter a valid phone number.");
    }

    const passwordHash = await bcrypt.hash(password, 12);

    await sql(
        `INSERT INTO users
         (name,email,phone,password_hash,role)
         VALUES(?,?,?,?,?)`,
        [name,email,phone,passwordHash,role]
    );

    res.status(201).json({
        message: "Registration successful"
    });
});

app.post("/api/login", loginLimit, async (req, res) => {
    const email = clean(req.body.email,150).toLowerCase();
    const password = String(req.body.password || "");

    const [user] = await sql(
        "SELECT * FROM users WHERE email=?",
        [email]
    );

    if (
        !user ||
        !(await bcrypt.compare(password,user.password_hash))
    ) {
        fail("Invalid email or password",401);
    }

    await new Promise((resolve,reject) => {
        req.session.regenerate(error =>
            error ? reject(error) : resolve()
        );
    });

    req.session.userId = user.id;

    res.json({
        message: "Login successful",
        role: user.role
    });
});

app.post("/api/logout", (req,res,next) => {
    req.session.destroy(error => {
        if (error) return next(error);
        res.clearCookie("safeora.sid");
        res.json({message:"Logged out"});
    });
});

app.get("/api/me", auth, (req,res) => {
    res.json(req.user);
});

// GUARDIAN MANAGEMENT

app.get("/api/contacts",auth,permit("user"),
async (req,res) => {
    res.json(await sql(
        `SELECT c.id,c.priority,c.accepted,
         u.name,u.email,u.phone
         FROM contacts c
         JOIN users u ON u.id=c.guardian_id
         WHERE c.user_id=? ORDER BY c.priority`,
        [req.user.id]
    ));
});

app.post("/api/contacts",auth,permit("user"),
async (req,res) => {
    const email = clean(req.body.email,150).toLowerCase();
    const priority = Number(req.body.priority);

    if (!Number.isInteger(priority) || priority < 1 || priority > 10) {
        fail("Priority must be between 1 and 10");
    }

    const [guardian] = await sql(
        "SELECT id FROM users WHERE email=? AND role='guardian'",
        [email]
    );

    if (!guardian) {
        fail("Guardian must register an account first");
    }

    await sql(
        `INSERT INTO contacts(user_id,guardian_id,priority)
         VALUES(?,?,?)`,
        [req.user.id,guardian.id,priority]
    );

    res.json({message:"Guardian invitation created"});
});

app.get("/api/invitations",auth,permit("guardian"),
async (req,res) => {
    res.json(await sql(
        `SELECT c.id,c.accepted,u.name
         FROM contacts c
         JOIN users u ON u.id=c.user_id
         WHERE c.guardian_id=?`,
        [req.user.id]
    ));
});

app.post("/api/invitations/:id",auth,permit("guardian"),
async (req,res) => {
    await sql(
        `UPDATE contacts SET accepted=TRUE
         WHERE id=? AND guardian_id=?`,
        [req.params.id,req.user.id]
    );

    res.json({message:"Invitation accepted"});
});

app.delete("/api/contacts/:id",auth,
async (req,res) => {
    await sql(
        `DELETE FROM contacts WHERE id=?
         AND (user_id=? OR guardian_id=?)`,
        [req.params.id,req.user.id,req.user.id]
    );

    await audit(req.user.id,"Guardian access removed");

    res.json({message:"Contact removed"});
});

// SOS ENGINE

function coordinates(body) {
    const lat = body.latitude;
    const lng = body.longitude;

    if (
        typeof lat === "number" &&
        typeof lng === "number" &&
        Number.isFinite(lat) &&
        Number.isFinite(lng) &&
        Math.abs(lat) <= 90 &&
        Math.abs(lng) <= 180
    ) {
        return [lat,lng,new Date()];
    }

    return [null,null,null];
}

function alertId(value) {
    if (!value) return crypto.randomUUID();

    if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value)) {
        fail("Invalid alert ID");
    }

    return value;
}

async function insertSOS(connection,userId,id,type,location) {
    const existing = await sql(
        "SELECT user_id FROM alerts WHERE id=?",
        [id],connection
    );

    if (existing.length) {
        if (existing[0].user_id !== userId) {
            fail("Invalid alert ID",409);
        }
        return;
    }

    await sql(
        `INSERT INTO alerts
         (id,user_id,type,latitude,longitude,location_time,expires_at)
         VALUES(?,?,?,?,?,?,DATE_ADD(UTC_TIMESTAMP(),INTERVAL 4 HOUR))`,
        [id,userId,type,...location],connection
    );

    const contacts = await sql(
        `SELECT id,priority FROM contacts
         WHERE user_id=? AND accepted=TRUE
         ORDER BY priority,id`,
        [userId],connection
    );

    const priorities = [...new Set(
        contacts.map(c => c.priority)
    )];

    for (const contact of contacts) {
        const level = priorities.indexOf(contact.priority);

        await sql(
            `INSERT INTO alert_recipients
             (alert_id,contact_id,priority,available_at,released_at)
             VALUES(?,?,?,?,?)`,
            [
                id,
                contact.id,
                contact.priority,
                new Date(Date.now() + level * 60000),
                level === 0 ? new Date() : null
            ],
            connection
        );
    }
}

async function createSOS(userId,id,type,location) {
    return transaction(async connection => {
        await sql(
            "SELECT id FROM users WHERE id=? FOR UPDATE",
            [userId],connection
        );

        await insertSOS(connection,userId,id,type,location);
    });
}

app.post("/api/sos",auth,permit("user"),
async (req,res) => {
    const id = alertId(req.body.id);

    const type = [
        "sos","silent","voice","shake"
    ].includes(req.body.type)
        ? req.body.type : "sos";

    await createSOS(
        req.user.id,id,type,coordinates(req.body)
    );

    const [result] = await sql(
        `SELECT COUNT(*) AS guardians
         FROM alert_recipients WHERE alert_id=?`,
        [id]
    );

    res.json({
        id,
        guardians:result.guardians,
        message:result.guardians
            ? "SOS recorded in Safeora"
            : "SOS recorded, but no accepted guardians are configured"
    });
});

app.get("/api/alerts",auth,permit("user"),
async (req,res) => {
    res.json(await sql(
        `SELECT a.*,
         (SELECT COUNT(*) FROM alert_recipients r
          WHERE r.alert_id=a.id
          AND r.released_at IS NOT NULL) AS available,
         (SELECT COUNT(*) FROM alert_recipients r
          WHERE r.alert_id=a.id
          AND r.acknowledged_at IS NOT NULL) AS acknowledgements
         FROM alerts a WHERE a.user_id=?
         ORDER BY a.created_at DESC LIMIT 100`,
        [req.user.id]
    ));
});

app.get("/api/guardian/alerts",auth,permit("guardian"),
async (req,res) => {
    res.json(await sql(
        `SELECT a.id,a.type,a.status,a.created_at,u.name,
         CASE WHEN a.status='active'
         AND a.expires_at>UTC_TIMESTAMP()
         THEN a.latitude ELSE NULL END AS latitude,
         CASE WHEN a.status='active'
         AND a.expires_at>UTC_TIMESTAMP()
         THEN a.longitude ELSE NULL END AS longitude,
         a.location_time,r.acknowledged_at
         FROM alert_recipients r
         JOIN contacts c ON c.id=r.contact_id
         JOIN alerts a ON a.id=r.alert_id
         JOIN users u ON u.id=a.user_id
         WHERE c.guardian_id=? AND c.accepted=TRUE
         AND r.released_at IS NOT NULL
         ORDER BY a.created_at DESC LIMIT 100`,
        [req.user.id]
    ));
});

app.post("/api/guardian/alerts/:id/ack",
auth,permit("guardian"),async (req,res) => {
    const result = await sql(
        `UPDATE alert_recipients r
         JOIN contacts c ON c.id=r.contact_id
         JOIN alerts a ON a.id=r.alert_id
         SET r.acknowledged_at=UTC_TIMESTAMP()
         WHERE r.alert_id=? AND c.guardian_id=?
         AND c.accepted=TRUE
         AND r.released_at IS NOT NULL
         AND a.status='active'
         AND a.expires_at>UTC_TIMESTAMP()`,
        [req.params.id,req.user.id]
    );

    if (!result.affectedRows) fail("Alert not found",404);

    res.json({message:"Alert acknowledged"});
});

app.post("/api/safe",auth,permit("user"),
async (req,res) => {
    await transaction(async connection => {
        await sql(
            "SELECT id FROM users WHERE id=? FOR UPDATE",
            [req.user.id],connection
        );

        await sql(
            `UPDATE alerts SET status='safe',
             latitude=NULL,longitude=NULL,location_time=NULL
             WHERE user_id=? AND status='active'`,
            [req.user.id],connection
        );

        await sql(
            `UPDATE journeys SET status='completed',
             latitude=NULL,longitude=NULL,location_time=NULL
             WHERE user_id=? AND status IN ('active','missed')`,
            [req.user.id],connection
        );
    });

    res.json({
        message:"Safety confirmed. Location sharing ended."
    });
});

// SAFETY JOURNEYS

app.post("/api/journeys",auth,permit("user"),
async (req,res) => {
    const destination = clean(req.body.destination);
    const minutes = Number(req.body.minutes);

    if (
        !destination ||
        !Number.isInteger(minutes) ||
        minutes < 1 || minutes > 720
    ) {
        fail("Enter a destination and 1–720 minutes");
    }

    const result = await sql(
        `INSERT INTO journeys
         (user_id,destination,vehicle_number,travel_mode,deadline)
         VALUES(?,?,?,?,?)`,
        [
            req.user.id,
            destination,
            clean(req.body.vehicle,30),
            clean(req.body.mode,30),
            new Date(Date.now()+minutes*60000)
        ]
    );

    res.json({
        id:result.insertId,
        message:"Journey started"
    });
});

app.get("/api/journeys",auth,permit("user"),
async (req,res) => {
    res.json(await sql(
        `SELECT * FROM journeys WHERE user_id=?
         ORDER BY id DESC LIMIT 100`,
        [req.user.id]
    ));
});

app.post("/api/journeys/:id/location",
auth,permit("user"),async (req,res) => {
    const [lat,lng,time] = coordinates(req.body);

    if (lat === null) fail("Invalid GPS position");

    const result = await sql(
        `UPDATE journeys SET latitude=?,longitude=?,location_time=?
         WHERE id=? AND user_id=? AND status='active'
         AND deadline>UTC_TIMESTAMP()`,
        [lat,lng,time,req.params.id,req.user.id]
    );

    if (!result.affectedRows) fail("Journey expired",409);

    res.json({message:"Location updated"});
});

app.post("/api/journeys/:id/end",
auth,permit("user"),async (req,res) => {
    const status = req.body.status === "cancelled"
        ? "cancelled" : "completed";

    await sql(
        `UPDATE journeys SET status=?,
         latitude=NULL,longitude=NULL,location_time=NULL
         WHERE id=? AND user_id=? AND status='active'`,
        [status,req.params.id,req.user.id]
    );

    res.json({message:"Journey ended"});
});

app.get("/api/guardian/journeys",auth,permit("guardian"),
async (req,res) => {
    res.json(await sql(
        `SELECT j.id,j.destination,j.travel_mode,j.vehicle_number,
         j.deadline,j.latitude,j.longitude,j.location_time,u.name
         FROM journeys j
         JOIN contacts c ON c.user_id=j.user_id
         JOIN users u ON u.id=j.user_id
         WHERE c.guardian_id=? AND c.accepted=TRUE
         AND j.status='active'
         AND j.deadline>UTC_TIMESTAMP()`,
        [req.user.id]
    ));
});

// CAMPUS, HOSTEL AND NGO REPORTS

app.get("/api/staff",auth,permit("user"),
async (req,res) => {
    res.json(await sql(
        `SELECT id,name,role FROM users
         WHERE role IN ('security','warden','ngo')`
    ));
});

app.post("/api/reports",auth,permit("user"),
async (req,res) => {
    const description = clean(req.body.description,5000);
    const category = clean(req.body.category,80);
    const staffId = Number(req.body.assigned_to) || null;

    if (!description || !category) {
        fail("Complete the report details");
    }

    if (staffId) {
        const [staff] = await sql(
            `SELECT id FROM users WHERE id=?
             AND role IN ('security','warden','ngo')`,
            [staffId]
        );

        if (!staff) fail("Invalid recipient");
    }

    await sql(
        `INSERT INTO reports
         (user_id,assigned_to,category,area,description)
         VALUES(?,?,?,?,?)`,
        [
            req.user.id,staffId,category,
            clean(req.body.area,150),description
        ]
    );

    res.json({
        message:staffId
            ? "Report shared with selected staff"
            : "Private report saved"
    });
});

app.get("/api/reports",auth,
permit("user","security","warden","ngo"),
async (req,res) => {
    const field = req.user.role === "user"
        ? "user_id" : "assigned_to";

    res.json(await sql(
        `SELECT * FROM reports WHERE ${field}=?
         ORDER BY id DESC LIMIT 100`,
        [req.user.id]
    ));
});

app.patch("/api/reports/:id",auth,
permit("security","warden","ngo"),
async (req,res) => {
    if (!["reviewing","resolved"].includes(req.body.status)) {
        fail("Invalid status");
    }

    const result = await sql(
        `UPDATE reports SET status=?
         WHERE id=? AND assigned_to=?`,
        [req.body.status,req.params.id,req.user.id]
    );

    if (!result.affectedRows) fail("Report not found",404);

    res.json({message:"Report status updated"});
});

app.delete("/api/reports/:id",auth,permit("user"),
async (req,res) => {
    await sql(
        "DELETE FROM reports WHERE id=? AND user_id=?",
        [req.params.id,req.user.id]
    );

    res.json({message:"Report deleted"});
});

// ENCRYPTED EVIDENCE VAULT

app.post("/api/evidence",auth,permit("user"),
async (req,res) => {
    const filename = clean(req.body.filename,255);
    const mime = clean(req.body.mime,100);

    const allowed = [
        "image/jpeg","image/png","image/webp",
        "audio/webm","audio/ogg","audio/mp4",
        "video/webm","video/mp4",
        "application/pdf"
    ];

    if (!filename || !allowed.includes(mime)) {
        fail("Unsupported file type");
    }

    const data = Buffer.from(
        String(req.body.data || ""),"base64"
    );

    if (!data.length || data.length > 8*1024*1024) {
        fail("Evidence must be under 8 MB");
    }

    const iv = crypto.randomBytes(12);

    const cipher = crypto.createCipheriv(
        "aes-256-gcm",vaultKey,iv
    );

    const encrypted = Buffer.concat([
        cipher.update(data),
        cipher.final()
    ]);

    await sql(
        `INSERT INTO evidence
         (user_id,filename,mime_type,encrypted_data,iv,auth_tag,sha256)
         VALUES(?,?,?,?,?,?,?)`,
        [
            req.user.id,filename,mime,encrypted,
            iv.toString("hex"),
            cipher.getAuthTag().toString("hex"),
            hash(data)
        ]
    );

    await audit(req.user.id,"Evidence encrypted and stored");

    res.json({message:"Evidence saved securely"});
});

app.get("/api/evidence",auth,permit("user"),
async (req,res) => {
    res.json(await sql(
        `SELECT id,filename,mime_type,sha256,created_at
         FROM evidence WHERE user_id=? ORDER BY id DESC`,
        [req.user.id]
    ));
});

app.get("/api/evidence/:id",auth,permit("user"),
async (req,res) => {
    const [item] = await sql(
        `SELECT * FROM evidence WHERE id=? AND user_id=?`,
        [req.params.id,req.user.id]
    );

    if (!item) fail("Evidence not found",404);

    const decipher = crypto.createDecipheriv(
        "aes-256-gcm",
        vaultKey,
        Buffer.from(item.iv,"hex")
    );

    decipher.setAuthTag(
        Buffer.from(item.auth_tag,"hex")
    );

    const data = Buffer.concat([
        decipher.update(item.encrypted_data),
        decipher.final()
    ]);

    if (hash(data) !== item.sha256) {
        fail("Evidence integrity check failed",500);
    }

    res.attachment(item.filename);
    res.type("application/octet-stream");
    res.send(data);
});

app.delete("/api/evidence/:id",auth,permit("user"),
async (req,res) => {
    await sql(
        "DELETE FROM evidence WHERE id=? AND user_id=?",
        [req.params.id,req.user.id]
    );

    res.json({message:"Evidence deleted"});
});

// VEHICLE NUMBER PLATE OCR

let ocrBusy = false;

app.post("/api/ocr",auth,permit("user"),
async (req,res) => {
    if (ocrBusy) fail("Scanner busy, try again",429);

    const image = Buffer.from(
        String(req.body.data || ""),"base64"
    );

    if (!image.length || image.length > 4*1024*1024) {
        fail("Choose an image below 4 MB");
    }

    let worker;
    ocrBusy = true;

    try {
        worker = await createWorker("eng");

        const result = await worker.recognize(image);

        const text = result.data.text
            .toUpperCase()
            .replace(/[^A-Z0-9 ]/g," ")
            .replace(/\s+/g," ")
            .trim()
            .slice(0,30);

        res.json({text});

    } finally {
        try {
            if (worker) await worker.terminate();
        } finally {
            ocrBusy = false;
        }
    }
});

// SMARTWATCH SOS

app.post("/api/watch/token",auth,permit("user"),
async (req,res) => {
    const token = crypto.randomBytes(32).toString("hex");

    await sql(
        `INSERT INTO watch_tokens(user_id,token_hash,expires_at)
         VALUES(?,?,DATE_ADD(UTC_TIMESTAMP(),INTERVAL 24 HOUR))`,
        [req.user.id,hash(token)]
    );

    res.json({token});
});

app.delete("/api/watch/token",auth,permit("user"),
async (req,res) => {
    await sql(
        "DELETE FROM watch_tokens WHERE user_id=?",
        [req.user.id]
    );

    res.json({message:"Watch access revoked"});
});

app.post("/api/watch/sos",async (req,res) => {
    const token = String(
        req.headers.authorization || ""
    ).replace(/^Bearer\s+/i,"");

    if (!/^[a-f0-9]{64}$/.test(token)) {
        fail("Invalid token",401);
    }

    const [record] = await sql(
        `SELECT user_id FROM watch_tokens
         WHERE token_hash=? AND expires_at>UTC_TIMESTAMP()`,
        [hash(token)]
    );

    if (!record) fail("Token expired",401);

    const id = alertId(req.body.id);

    await createSOS(
        record.user_id,id,"smartwatch",coordinates(req.body)
    );

    res.json({
        id,
        message:"Watch SOS recorded. Guardian delivery not confirmed."
    });
});

// ADMINISTRATOR DASHBOARD

app.get("/api/admin/stats",auth,permit("admin"),
async (req,res) => {
    const [users] = await sql(
        "SELECT COUNT(*) AS total FROM users"
    );

    const [alerts] = await sql(
        "SELECT COUNT(*) AS total FROM alerts"
    );

    const [reports] = await sql(
        "SELECT COUNT(*) AS total FROM reports"
    );

    res.json({
        users:users.total,
        alerts:alerts.total,
        reports:reports.total
    });
});

app.get("/api/admin/users",auth,permit("admin"),
async (req,res) => {
    res.json(await sql(
        `SELECT id,name,email,role,created_at
         FROM users ORDER BY id DESC`
    ));
});

app.patch("/api/admin/users/:id/role",
auth,permit("admin"),async (req,res) => {
    const role = req.body.role;

    if (!["security","warden","ngo"].includes(role)) {
        fail("Invalid staff role");
    }

    const result = await sql(
        `UPDATE users SET role=?
         WHERE id=? AND role='guardian'
         AND NOT EXISTS(
             SELECT 1 FROM contacts
             WHERE guardian_id=users.id
         )`,
        [role,req.params.id]
    );

    if (!result.affectedRows) {
        fail("Choose an unlinked guardian account");
    }

    await audit(req.user.id,"Staff role assigned");

    res.json({message:"Staff role assigned"});
});

// SETTINGS AND PRIVACY

app.get("/api/audit",auth,async (req,res) => {
    res.json(await sql(
        `SELECT action,created_at FROM audit_logs
         WHERE user_id=? ORDER BY id DESC LIMIT 100`,
        [req.user.id]
    ));
});

app.patch("/api/language",auth,async (req,res) => {
    if (!["en","mr","hi"].includes(req.body.language)) {
        fail("Invalid language");
    }

    await sql(
        "UPDATE users SET language=? WHERE id=?",
        [req.body.language,req.user.id]
    );

    res.json({message:"Language preference saved"});
});

app.post("/api/password",auth,async (req,res) => {
    const [user] = await sql(
        "SELECT password_hash FROM users WHERE id=?",
        [req.user.id]
    );

    if (!(await bcrypt.compare(
        String(req.body.oldPassword || ""),
        user.password_hash
    ))) {
        fail("Incorrect current password",401);
    }

    const password = String(req.body.newPassword || "");

    if (password.length < 10 ||
        Buffer.byteLength(password) > 72) {
        fail("Use a password of 10–72 bytes");
    }

    await sql(
        "UPDATE users SET password_hash=? WHERE id=?",
        [await bcrypt.hash(password,12),req.user.id]
    );

    res.json({message:"Password changed"});
});

// BACKGROUND SAFETY TIMER

let processing = false;

async function processTimers() {
    if (processing) return;
    processing = true;

    try {
        const journeys = await sql(
            `SELECT id,user_id FROM journeys
             WHERE status='active'
             AND deadline<=UTC_TIMESTAMP()
             LIMIT 100`
        );

        for (const row of journeys) {
            await transaction(async connection => {

                await sql(
                    "SELECT id FROM users WHERE id=? FOR UPDATE",
                    [row.user_id],connection
                );

                const [journey] = await sql(
                    `SELECT * FROM journeys
                     WHERE id=? AND status='active'
                     AND deadline<=UTC_TIMESTAMP()
                     FOR UPDATE`,
                    [row.id],connection
                );

                if (!journey) return;

                await insertSOS(
                    connection,
                    journey.user_id,
                    "timer-" + journey.id,
                    "missed-check-in",
                    [
                        journey.latitude,
                        journey.longitude,
                        journey.location_time
                    ]
                );

                await sql(
                    `UPDATE journeys SET status='missed',
                     alert_created=TRUE,
                     latitude=NULL,longitude=NULL,
                     location_time=NULL WHERE id=?`,
                    [journey.id],connection
                );
            });
        }

        // Release next guardian priority if not acknowledged.

        await sql(
            `UPDATE alert_recipients r
             JOIN alerts a ON a.id=r.alert_id
             JOIN contacts c ON c.id=r.contact_id
             LEFT JOIN alert_recipients ack
               ON ack.alert_id=r.alert_id
               AND ack.acknowledged_at IS NOT NULL
             SET r.released_at=UTC_TIMESTAMP()
             WHERE r.released_at IS NULL
             AND r.available_at<=UTC_TIMESTAMP()
             AND ack.alert_id IS NULL
             AND c.accepted=TRUE
             AND a.status='active'
             AND a.expires_at>UTC_TIMESTAMP()`
        );

        await sql(
            `UPDATE alerts SET status='expired',
             latitude=NULL,longitude=NULL,location_time=NULL
             WHERE status='active'
             AND expires_at<=UTC_TIMESTAMP()`
        );

        await sql(
            "DELETE FROM watch_tokens WHERE expires_at<=UTC_TIMESTAMP()"
        );

    } catch (error) {
        console.error("Timer error:",error.code || error.name);
    } finally {
        processing = false;
    }
}

// ERROR HANDLING

app.use("/api",(req,res) => {
    res.status(404).json({
        error:"API endpoint not found"
    });
});

app.use((error,req,res,next) => {
    if (error.code === "ER_DUP_ENTRY") {
        return res.status(409).json({
            error:"Account or record already exists"
        });
    }

    console.error(error.code || error.name);

    res.status(error.status || 500).json({
        error:error.status && error.status < 500
            ? error.message
            : "Server error. Check VS Code terminal."
    });
});

// CREATE ADMIN AND START SERVER

async function start() {
    await sql("SELECT 1");

    const email = clean(
        process.env.ADMIN_EMAIL,150
    ).toLowerCase();

    const password = String(
        process.env.ADMIN_PASSWORD || ""
    );

    if (
        !email ||
        password.length < 12 ||
        Buffer.byteLength(password) > 72
    ) {
        throw new Error("Configure strong admin credentials in .env");
    }

    const [admin] = await sql(
        "SELECT id,role FROM users WHERE email=?",
        [email]
    );

    if (!admin) {
        await sql(
            `INSERT INTO users(name,email,password_hash,role)
             VALUES(?,?,?,'admin')`,
            [
                "Safeora Administrator",
                email,
                await bcrypt.hash(password,12)
            ]
        );

        console.log("Administrator created");
    } else if (admin.role !== "admin") {
        throw new Error("Admin email already used");
    }

    setInterval(processTimers,5000);
    processTimers();

    app.listen(PORT,"127.0.0.1",() => {
        console.log("MySQL connected successfully");
        console.log(`Safeora: http://localhost:${PORT}`);
    });
}

start().catch(error => {
    console.error("Startup error:",error.message);
    process.exit(1);
});
