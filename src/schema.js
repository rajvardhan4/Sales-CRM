// Database schema. Migrations are additive and idempotent: each entry runs once and is
// recorded in schema_migrations. To change the schema later, APPEND a new migration — never edit old ones.
// Compatible with MySQL 8+ and MariaDB 10.5+ (Hostinger).

export const migrations = [
  {
    id: 1,
    name: 'initial schema',
    statements: [
      `CREATE TABLE IF NOT EXISTS users (
        id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(120) NOT NULL,
        email VARCHAR(190) NOT NULL,
        password_hash VARCHAR(100) NOT NULL,
        role ENUM('admin','manager','caller') NOT NULL DEFAULT 'caller',
        is_active TINYINT(1) NOT NULL DEFAULT 1,
        failed_logins INT NOT NULL DEFAULT 0,
        locked_until DATETIME NULL,
        last_login_at DATETIME NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY uq_users_email (email)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

      `CREATE TABLE IF NOT EXISTS sessions (
        id CHAR(64) NOT NULL PRIMARY KEY,
        user_id INT UNSIGNED NOT NULL,
        csrf_token VARCHAR(64) NOT NULL,
        ip VARCHAR(64) NULL,
        user_agent VARCHAR(255) NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        expires_at DATETIME NOT NULL,
        KEY idx_sessions_user (user_id),
        KEY idx_sessions_expires (expires_at),
        CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

      `CREATE TABLE IF NOT EXISTS api_tokens (
        id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        user_id INT UNSIGNED NOT NULL,
        name VARCHAR(80) NOT NULL,
        token_hash CHAR(64) NOT NULL,
        token_prefix VARCHAR(16) NOT NULL,
        last_used_at DATETIME NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        revoked_at DATETIME NULL,
        UNIQUE KEY uq_api_tokens_hash (token_hash),
        KEY idx_api_tokens_user (user_id),
        CONSTRAINT fk_api_tokens_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

      `CREATE TABLE IF NOT EXISTS campaigns (
        id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(160) NOT NULL,
        source VARCHAR(40) NOT NULL DEFAULT 'meta',
        description TEXT NULL,
        is_active TINYINT(1) NOT NULL DEFAULT 1,
        settings JSON NULL,
        created_by INT UNSIGNED NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY uq_campaigns_name (name)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

      `CREATE TABLE IF NOT EXISTS leads (
        id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        campaign_id INT UNSIGNED NOT NULL,
        external_id VARCHAR(100) NULL,
        full_name VARCHAR(200) NOT NULL DEFAULT '',
        phone VARCHAR(40) NULL,
        phone_normalized VARCHAR(20) NULL,
        email VARCHAR(190) NULL,
        website VARCHAR(255) NULL,
        company VARCHAR(200) NULL,
        platform VARCHAR(20) NULL,
        ad_name VARCHAR(200) NULL,
        adset_name VARCHAR(200) NULL,
        source_campaign VARCHAR(200) NULL,
        form_name VARCHAR(200) NULL,
        answers JSON NULL,
        source_meta JSON NULL,
        stage VARCHAR(30) NOT NULL DEFAULT 'new',
        owner_id INT UNSIGNED NULL,
        score TINYINT UNSIGNED NOT NULL DEFAULT 0,
        score_reasons JSON NULL,
        is_junk TINYINT(1) NOT NULL DEFAULT 0,
        duplicate_of INT UNSIGNED NULL,
        call_count INT NOT NULL DEFAULT 0,
        message_count INT NOT NULL DEFAULT 0,
        last_contacted_at DATETIME NULL,
        last_outcome VARCHAR(30) NULL,
        next_followup_at DATETIME NULL,
        lead_created_at DATETIME NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uq_leads_campaign_external (campaign_id, external_id),
        KEY idx_leads_phone (phone_normalized),
        KEY idx_leads_email (email),
        KEY idx_leads_stage (stage),
        KEY idx_leads_owner (owner_id),
        KEY idx_leads_followup (next_followup_at),
        KEY idx_leads_score (score),
        KEY idx_leads_created (lead_created_at),
        CONSTRAINT fk_leads_campaign FOREIGN KEY (campaign_id) REFERENCES campaigns(id) ON DELETE RESTRICT,
        CONSTRAINT fk_leads_owner FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE SET NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

      `CREATE TABLE IF NOT EXISTS activities (
        id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        lead_id INT UNSIGNED NOT NULL,
        user_id INT UNSIGNED NULL,
        type VARCHAR(20) NOT NULL,
        outcome VARCHAR(30) NULL,
        notes TEXT NULL,
        meta JSON NULL,
        via VARCHAR(10) NOT NULL DEFAULT 'app',
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        KEY idx_activities_lead (lead_id, created_at),
        KEY idx_activities_user (user_id, created_at),
        KEY idx_activities_created (created_at),
        CONSTRAINT fk_activities_lead FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE CASCADE,
        CONSTRAINT fk_activities_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

      `CREATE TABLE IF NOT EXISTS audit_log (
        id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        user_id INT UNSIGNED NULL,
        action VARCHAR(60) NOT NULL,
        entity VARCHAR(40) NULL,
        entity_id VARCHAR(40) NULL,
        meta JSON NULL,
        ip VARCHAR(64) NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        KEY idx_audit_created (created_at),
        KEY idx_audit_user (user_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    ],
  },
  {
    id: 2,
    name: 'call recordings + app settings',
    statements: [
      `CREATE TABLE IF NOT EXISTS app_settings (
        k VARCHAR(60) NOT NULL PRIMARY KEY,
        v JSON NULL,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

      `CREATE TABLE IF NOT EXISTS call_recordings (
        id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        lead_id INT UNSIGNED NULL,
        uploaded_by INT UNSIGNED NULL,
        company_number VARCHAR(20) NULL,
        phone VARCHAR(40) NULL,
        phone_normalized VARCHAR(20) NULL,
        match_status VARCHAR(12) NOT NULL DEFAULT 'unmatched',
        called_at DATETIME NULL,
        duration_sec INT NULL,
        file_name VARCHAR(255) NOT NULL,
        content_hash CHAR(64) NOT NULL,
        storage_key VARCHAR(80) NULL,
        mime VARCHAR(80) NULL,
        size_bytes INT UNSIGNED NOT NULL DEFAULT 0,
        status VARCHAR(15) NOT NULL DEFAULT 'pending',
        attempts INT NOT NULL DEFAULT 0,
        claimed_at DATETIME NULL,
        transcript MEDIUMTEXT NULL,
        language VARCHAR(10) NULL,
        analysis JSON NULL,
        verdict VARCHAR(20) NULL,
        activity_id INT UNSIGNED NULL,
        error VARCHAR(500) NULL,
        is_test TINYINT(1) NOT NULL DEFAULT 0,
        audio_deleted_at DATETIME NULL,
        processed_at DATETIME NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uq_recordings_hash (content_hash),
        KEY idx_recordings_status (status, id),
        KEY idx_recordings_lead (lead_id, created_at),
        KEY idx_recordings_phone (phone_normalized),
        KEY idx_recordings_created (created_at),
        CONSTRAINT fk_recordings_lead FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE SET NULL,
        CONSTRAINT fk_recordings_user FOREIGN KEY (uploaded_by) REFERENCES users(id) ON DELETE SET NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    ],
  },
  {
    id: 3,
    name: 'call recordings: source (manual upload / auto-fetch)',
    statements: [
      "ALTER TABLE call_recordings ADD COLUMN source VARCHAR(10) NOT NULL DEFAULT 'upload' AFTER uploaded_by",
    ],
  },
  {
    id: 4,
    name: 'call recordings: local AI (Ollama on the worker PC) attempt counter',
    statements: [
      'ALTER TABLE call_recordings ADD COLUMN ai_attempts TINYINT UNSIGNED NOT NULL DEFAULT 0 AFTER attempts',
    ],
  },
  {
    id: 5,
    name: 'call recordings: files already taken from the Google Drive folder',
    statements: [
      `CREATE TABLE IF NOT EXISTS drive_files (
        file_id VARCHAR(128) NOT NULL PRIMARY KEY,
        name VARCHAR(255) NOT NULL DEFAULT '',
        status VARCHAR(12) NOT NULL,
        recording_id INT UNSIGNED NULL,
        note VARCHAR(255) NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        KEY idx_drive_files_created (created_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    ],
  },
  {
    id: 6,
    name: 'password reset links + temporary-password flag',
    statements: [
      `CREATE TABLE IF NOT EXISTS password_resets (
        token_hash CHAR(64) NOT NULL PRIMARY KEY,
        user_id INT UNSIGNED NOT NULL,
        expires_at DATETIME NOT NULL,
        used_at DATETIME NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        KEY idx_password_resets_user (user_id, created_at),
        CONSTRAINT fk_password_resets_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
      'ALTER TABLE users ADD COLUMN temp_password TINYINT(1) NOT NULL DEFAULT 0 AFTER password_hash',
    ],
  },
  {
    id: 7,
    name: 'call recordings: saved phone contacts that belong to a lead',
    statements: [
      // Binary collation: general ones treat different emoji as the same contact name.
      `CREATE TABLE IF NOT EXISTS contact_links (
        id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        contact VARCHAR(190) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
        lead_id INT UNSIGNED NOT NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY uq_contact_links_contact (contact),
        CONSTRAINT fk_contact_links_lead FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    ],
  },
  {
    id: 8,
    name: 'call recordings: Hinglish transcript next to the original one',
    statements: [
      'ALTER TABLE call_recordings ADD COLUMN transcript_original MEDIUMTEXT NULL AFTER transcript',
      'ALTER TABLE call_recordings ADD COLUMN roman_tries TINYINT UNSIGNED NOT NULL DEFAULT 0 AFTER transcript_original',
    ],
  },
  {
    id: 9,
    name: 'call recordings: when the Call button was pressed (matches recordings that carry only a contact name)',
    statements: [
      `CREATE TABLE IF NOT EXISTS call_taps (
        id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        lead_id INT UNSIGNED NOT NULL,
        user_id INT UNSIGNED NULL,
        tapped_at DATETIME NOT NULL,
        recording_id INT UNSIGNED NULL,
        KEY idx_call_taps_time (tapped_at),
        CONSTRAINT fk_call_taps_lead FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    ],
  },
];
