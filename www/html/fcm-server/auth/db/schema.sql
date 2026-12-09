-- TODO(real-db): схема для реальной БД (MySQL 8 / MariaDB 10.5+).
-- Создайте ОТДЕЛЬНУЮ базу (например meridian_premium) и отдельного пользователя.
-- НЕ применять к существующей базе crypto_alerts. Файл ничего не выполняет сам.
--
--   CREATE DATABASE meridian_premium CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
--   CREATE USER 'meridian_premium'@'localhost' IDENTIFIED BY '<СЕКРЕТ>';
--   GRANT SELECT, INSERT, UPDATE, DELETE ON meridian_premium.* TO 'meridian_premium'@'localhost';

CREATE TABLE IF NOT EXISTS users (
  id            CHAR(36)     NOT NULL PRIMARY KEY,
  install_hash  CHAR(64)     NOT NULL UNIQUE,          -- sha256(installId)
  created_at    DATETIME(3)  NOT NULL,
  last_seen_at  DATETIME(3)  NOT NULL
);

CREATE TABLE IF NOT EXISTS subscriptions (
  token_hash        CHAR(64)      NOT NULL PRIMARY KEY, -- sha256(purchaseToken)
  user_id           CHAR(36)      NOT NULL,
  purchase_token    TEXT          NOT NULL,             -- нужен для повторной проверки в Google
  product_id        VARCHAR(128)  NOT NULL,
  status            VARCHAR(32)   NOT NULL,             -- active|canceled|grace|on_hold|paused|expired|pending|unknown
  expiry_time       DATETIME(3)   NULL,
  auto_renewing     TINYINT(1)    NOT NULL DEFAULT 0,
  is_test           TINYINT(1)    NOT NULL DEFAULT 0,
  acknowledged      TINYINT(1)    NOT NULL DEFAULT 0,
  latest_order_id   VARCHAR(128)  NULL,
  last_verified_at  DATETIME(3)   NOT NULL,
  created_at        DATETIME(3)   NOT NULL,
  updated_at        DATETIME(3)   NOT NULL,
  KEY idx_subs_user (user_id),
  KEY idx_subs_status_expiry (status, expiry_time),
  CONSTRAINT fk_subs_user FOREIGN KEY (user_id) REFERENCES users (id)
);

-- Только staging/development. В production таблица не используется.
CREATE TABLE IF NOT EXISTS dev_grants (
  user_id     CHAR(36)    NOT NULL PRIMARY KEY,
  enabled_at  DATETIME(3) NOT NULL,
  expires_at  DATETIME(3) NOT NULL
);
