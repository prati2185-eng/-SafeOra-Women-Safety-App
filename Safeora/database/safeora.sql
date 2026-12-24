
CREATE DATABASE IF NOT EXISTS safeora
CHARACTER SET utf8mb4;

USE safeora;

CREATE TABLE IF NOT EXISTS users (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    email VARCHAR(150) UNIQUE NOT NULL,
    phone VARCHAR(20),
    password_hash VARCHAR(255) NOT NULL,
    role ENUM(
        'user','guardian','security',
        'warden','ngo','admin'
    ) DEFAULT 'user',
    language VARCHAR(10) DEFAULT 'en',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS contacts (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    guardian_id INT NOT NULL,
    priority INT DEFAULT 1,
    accepted BOOLEAN DEFAULT FALSE,
    UNIQUE(user_id, guardian_id),
    FOREIGN KEY (user_id)
        REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (guardian_id)
        REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS alerts (
    id VARCHAR(80) PRIMARY KEY,
    user_id INT NOT NULL,
    type VARCHAR(50) NOT NULL,
    latitude DOUBLE,
    longitude DOUBLE,
    location_time DATETIME,
    status ENUM('active','safe','expired')
        DEFAULT 'active',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    expires_at DATETIME NOT NULL,
    FOREIGN KEY (user_id)
        REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS alert_recipients (
    alert_id VARCHAR(80) NOT NULL,
    contact_id INT NOT NULL,
    priority INT NOT NULL,
    available_at DATETIME NOT NULL,
    released_at DATETIME,
    acknowledged_at DATETIME,
    PRIMARY KEY (alert_id, contact_id),
    FOREIGN KEY (alert_id)
        REFERENCES alerts(id) ON DELETE CASCADE,
    FOREIGN KEY (contact_id)
        REFERENCES contacts(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS journeys (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    destination VARCHAR(200) NOT NULL,
    vehicle_number VARCHAR(30),
    travel_mode VARCHAR(30),
    latitude DOUBLE,
    longitude DOUBLE,
    location_time DATETIME,
    deadline DATETIME NOT NULL,
    status ENUM('active','completed','missed','cancelled')
        DEFAULT 'active',
    alert_created BOOLEAN DEFAULT FALSE,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id)
        REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS reports (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    assigned_to INT,
    category VARCHAR(80) NOT NULL,
    area VARCHAR(150),
    description TEXT NOT NULL,
    status ENUM('submitted','reviewing','resolved')
        DEFAULT 'submitted',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id)
        REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (assigned_to)
        REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS evidence (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    filename VARCHAR(255) NOT NULL,
    mime_type VARCHAR(100) NOT NULL,
    encrypted_data LONGBLOB NOT NULL,
    iv VARCHAR(32) NOT NULL,
    auth_tag VARCHAR(32) NOT NULL,
    sha256 VARCHAR(64) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id)
        REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS watch_tokens (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    token_hash CHAR(64) UNIQUE NOT NULL,
    expires_at DATETIME NOT NULL,
    FOREIGN KEY (user_id)
        REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS audit_logs (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    action VARCHAR(255) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id)
        REFERENCES users(id) ON DELETE CASCADE
);
