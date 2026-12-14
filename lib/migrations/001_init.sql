-- KONTENT SENSEI platform: initial schema.
-- Money is integer kobo. Times are timestamptz. Business content lives in the database so the owner can
-- change it from the dashboard; nothing here invents products, prices or contact details.

CREATE TABLE admin_users (
  id               bigserial PRIMARY KEY,
  email            text NOT NULL UNIQUE,
  name             text NOT NULL,
  role             text NOT NULL CHECK (role IN ('owner', 'staff')),
  password_hash    text NOT NULL,
  must_change_password boolean NOT NULL DEFAULT false,
  session_version  integer NOT NULL DEFAULT 0,
  active           boolean NOT NULL DEFAULT true,
  last_login_at    timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE settings (
  key         text PRIMARY KEY,
  value       jsonb NOT NULL,
  updated_by  bigint REFERENCES admin_users(id) ON DELETE SET NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Public images (product images, hero and about images). Small, so they live in Postgres and are
-- served from /media with immutable cache headers.
CREATE TABLE media (
  id          bigserial PRIMARY KEY,
  sha256      text NOT NULL UNIQUE,
  mime        text NOT NULL CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp')),
  bytes       bytea NOT NULL,
  size        integer NOT NULL,
  width       integer,
  height      integer,
  created_by  bigint REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Private files (audio, artwork, supporting documents, digital product files). The bytes live in the
-- private object store (Vercel Blob in production, a local folder in development); this row is the record.
CREATE TABLE files (
  id             bigserial PRIMARY KEY,
  public_id      text NOT NULL UNIQUE,
  driver         text NOT NULL CHECK (driver IN ('local', 'vercel-blob')),
  storage_key    text NOT NULL UNIQUE,
  kind           text NOT NULL CHECK (kind IN ('audio', 'artwork', 'document', 'product_file')),
  original_name  text NOT NULL,
  mime           text NOT NULL,
  declared_size  bigint NOT NULL CHECK (declared_size > 0),
  size           bigint,
  status         text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'stored', 'rejected', 'deleted')),
  session_hash   text,
  uploaded_by    text NOT NULL,
  width          integer,
  height         integer,
  reject_reason  text,
  linked_at      timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  completed_at   timestamptz,
  deleted_at     timestamptz
);
CREATE INDEX files_session ON files (session_hash) WHERE session_hash IS NOT NULL;
CREATE INDEX files_orphans ON files (created_at) WHERE linked_at IS NULL;

CREATE TABLE categories (
  id          bigserial PRIMARY KEY,
  name        text NOT NULL,
  slug        text NOT NULL UNIQUE,
  description text NOT NULL DEFAULT '',
  icon        text NOT NULL DEFAULT 'spark',
  sort        integer NOT NULL DEFAULT 0,
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Four kinds of offering:
--   digital       bought and delivered online (files and/or access instructions after verified payment)
--   service       package + intake brief + payment; the owner delivers the work
--   distribution  package + structured release submission + payment; the owner reviews and processes
--   custom        a brief is submitted, the owner sends a quote with a payment link
CREATE TABLE products (
  id              bigserial PRIMARY KEY,
  category_id     bigint REFERENCES categories(id) ON DELETE SET NULL,
  type            text NOT NULL CHECK (type IN ('digital', 'service', 'distribution', 'custom')),
  name            text NOT NULL,
  slug            text NOT NULL UNIQUE,
  summary         text NOT NULL DEFAULT '',
  description     text NOT NULL DEFAULT '',
  image_id        bigint REFERENCES media(id) ON DELETE SET NULL,
  price_kobo      integer CHECK (price_kobo IS NULL OR price_kobo >= 0),
  sale_price_kobo integer CHECK (sale_price_kobo IS NULL OR sale_price_kobo >= 0),
  features        jsonb NOT NULL DEFAULT '[]'::jsonb,
  deliverables    jsonb NOT NULL DEFAULT '[]'::jsonb,
  requirements    jsonb NOT NULL DEFAULT '[]'::jsonb,
  faqs            jsonb NOT NULL DEFAULT '[]'::jsonb,
  intake_fields   jsonb NOT NULL DEFAULT '[]'::jsonb,
  delivery_period text NOT NULL DEFAULT '',
  delivery_note   text NOT NULL DEFAULT '',
  allow_quantity  boolean NOT NULL DEFAULT false,
  max_quantity    integer NOT NULL DEFAULT 1 CHECK (max_quantity BETWEEN 1 AND 100),
  max_tracks      integer CHECK (max_tracks IS NULL OR max_tracks BETWEEN 1 AND 50),
  status          text NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'unavailable', 'hidden')),
  featured        boolean NOT NULL DEFAULT false,
  archived        boolean NOT NULL DEFAULT false,
  sort            integer NOT NULL DEFAULT 0,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX products_category ON products (category_id, sort);

-- Package variations (e.g. tiers). When a product has active packages, the customer must choose one.
CREATE TABLE product_packages (
  id              bigserial PRIMARY KEY,
  product_id      bigint NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  name            text NOT NULL,
  description     text NOT NULL DEFAULT '',
  price_kobo      integer NOT NULL CHECK (price_kobo >= 0),
  sale_price_kobo integer CHECK (sale_price_kobo IS NULL OR sale_price_kobo >= 0),
  features        jsonb NOT NULL DEFAULT '[]'::jsonb,
  delivery_period text NOT NULL DEFAULT '',
  max_tracks      integer CHECK (max_tracks IS NULL OR max_tracks BETWEEN 1 AND 50),
  active          boolean NOT NULL DEFAULT true,
  archived        boolean NOT NULL DEFAULT false,
  sort            integer NOT NULL DEFAULT 0
);
CREATE INDEX product_packages_product ON product_packages (product_id, sort);

-- Files delivered to buyers of a digital product.
CREATE TABLE product_assets (
  id          bigserial PRIMARY KEY,
  product_id  bigint NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  file_id     bigint NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  label       text NOT NULL DEFAULT '',
  sort        integer NOT NULL DEFAULT 0,
  UNIQUE (product_id, file_id)
);

CREATE TABLE customers (
  id                bigserial PRIMARY KEY,
  email             text NOT NULL UNIQUE,
  name              text NOT NULL,
  phone             text NOT NULL DEFAULT '',
  country           text NOT NULL DEFAULT '',
  artist_name       text NOT NULL DEFAULT '',
  last_activity_at  timestamptz NOT NULL DEFAULT now(),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX customers_activity ON customers (last_activity_at DESC);

CREATE TABLE custom_requests (
  id                bigserial PRIMARY KEY,
  reference         text NOT NULL UNIQUE,
  access_token      text NOT NULL,
  client_key        text UNIQUE,
  customer_id       bigint NOT NULL REFERENCES customers(id),
  product_id        bigint REFERENCES products(id) ON DELETE SET NULL,
  name              text NOT NULL,
  email             text NOT NULL,
  phone             text NOT NULL DEFAULT '',
  country           text NOT NULL DEFAULT '',
  artist_name       text NOT NULL DEFAULT '',
  project_type      text NOT NULL DEFAULT '',
  goals             text NOT NULL DEFAULT '',
  budget            text NOT NULL DEFAULT '',
  timeline          text NOT NULL DEFAULT '',
  links             text NOT NULL DEFAULT '',
  brief             text NOT NULL,
  status            text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'reviewing', 'quoted', 'paid', 'declined', 'closed')),
  quote_title       text,
  quote_amount_kobo integer CHECK (quote_amount_kobo IS NULL OR quote_amount_kobo > 0),
  quote_message     text,
  quote_order_id    bigint,
  quoted_at         timestamptz,
  decline_reason    text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX custom_requests_status ON custom_requests (status, created_at DESC);

CREATE SEQUENCE order_number_seq START 1001;

CREATE TABLE orders (
  id                bigserial PRIMARY KEY,
  order_number      integer NOT NULL UNIQUE,
  reference         text NOT NULL UNIQUE,
  access_token      text NOT NULL,
  client_key        text UNIQUE,
  kind              text NOT NULL DEFAULT 'purchase' CHECK (kind IN ('purchase', 'quote')),
  request_id        bigint REFERENCES custom_requests(id) ON DELETE SET NULL,
  customer_id       bigint NOT NULL REFERENCES customers(id),
  customer_name     text NOT NULL,
  customer_email    text NOT NULL,
  customer_phone    text NOT NULL DEFAULT '',
  customer_country  text NOT NULL DEFAULT '',
  product_type      text NOT NULL CHECK (product_type IN ('digital', 'service', 'distribution', 'custom')),
  intake            jsonb NOT NULL DEFAULT '[]'::jsonb,
  customer_note     text NOT NULL DEFAULT '',
  subtotal_kobo     integer NOT NULL CHECK (subtotal_kobo >= 0),
  discount_kobo     integer NOT NULL DEFAULT 0 CHECK (discount_kobo >= 0),
  total_kobo        integer NOT NULL CHECK (total_kobo > 0),
  currency          text NOT NULL DEFAULT 'NGN',
  payment_status    text NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid', 'pending', 'paid', 'failed', 'refund_pending', 'refunded')),
  status            text NOT NULL DEFAULT 'pending_payment' CHECK (status IN ('pending_payment', 'paid', 'processing', 'in_progress', 'awaiting_customer', 'completed', 'cancelled', 'refunded')),
  expires_at        timestamptz,
  paid_at           timestamptz,
  completed_at      timestamptz,
  cancelled_at      timestamptz,
  cancel_reason     text,
  needs_attention   text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CHECK (total_kobo = subtotal_kobo - discount_kobo)
);
CREATE INDEX orders_created ON orders (created_at DESC);
CREATE INDEX orders_status ON orders (status, payment_status);
CREATE INDEX orders_customer ON orders (customer_id);
ALTER TABLE custom_requests ADD CONSTRAINT custom_requests_quote_order FOREIGN KEY (quote_order_id) REFERENCES orders(id) ON DELETE SET NULL;

-- Each line keeps the names and prices charged at the time, so catalogue edits never change old orders.
CREATE TABLE order_items (
  id                  bigserial PRIMARY KEY,
  order_id            bigint NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id          bigint REFERENCES products(id) ON DELETE SET NULL,
  package_id          bigint REFERENCES product_packages(id) ON DELETE SET NULL,
  product_type        text NOT NULL,
  product_name        text NOT NULL,
  package_name        text,
  regular_unit_kobo   integer NOT NULL CHECK (regular_unit_kobo >= 0),
  unit_price_kobo     integer NOT NULL CHECK (unit_price_kobo >= 0),
  quantity            integer NOT NULL CHECK (quantity > 0),
  line_total_kobo     integer NOT NULL CHECK (line_total_kobo >= 0),
  delivery_period     text NOT NULL DEFAULT '',
  deliverables        jsonb NOT NULL DEFAULT '[]'::jsonb
);
CREATE INDEX order_items_order ON order_items (order_id);
CREATE INDEX order_items_product ON order_items (product_id);

CREATE TABLE payments (
  id                      bigserial PRIMARY KEY,
  order_id                bigint NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  provider                text NOT NULL DEFAULT 'paystack',
  reference               text NOT NULL UNIQUE,
  amount_kobo             integer NOT NULL,
  currency                text NOT NULL DEFAULT 'NGN',
  status                  text NOT NULL DEFAULT 'initialized' CHECK (status IN ('initialized', 'pending', 'success', 'failed', 'abandoned', 'mismatch', 'reversed', 'error')),
  authorization_url       text,
  access_code             text,
  provider_transaction_id text,
  gateway_response        text,
  channel                 text,
  paid_amount_kobo        integer,
  paid_at                 timestamptz,
  verified_at             timestamptz,
  last_error              text,
  raw                     jsonb,
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payments_order ON payments (order_id);
CREATE INDEX payments_status ON payments (status, created_at);

-- Every webhook event once. A repeat of the same event is recognised by event_key and ignored.
CREATE TABLE payment_events (
  id            bigserial PRIMARY KEY,
  event_key     text NOT NULL UNIQUE,
  event_type    text NOT NULL,
  reference     text,
  payload       jsonb NOT NULL,
  received_at   timestamptz NOT NULL DEFAULT now(),
  processed_at  timestamptz,
  result        text
);

CREATE TABLE refunds (
  id            bigserial PRIMARY KEY,
  order_id      bigint NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  payment_id    bigint NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
  reference     text NOT NULL UNIQUE,
  amount_kobo   integer NOT NULL,
  status        text NOT NULL DEFAULT 'requested',
  last_error    text,
  raw           jsonb,
  created_by    bigint REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE distribution_submissions (
  id                  bigserial PRIMARY KEY,
  reference           text NOT NULL UNIQUE,
  access_token        text NOT NULL,
  order_id            bigint UNIQUE REFERENCES orders(id) ON DELETE SET NULL,
  customer_id         bigint NOT NULL REFERENCES customers(id),
  product_id          bigint REFERENCES products(id) ON DELETE SET NULL,
  package_id          bigint REFERENCES product_packages(id) ON DELETE SET NULL,
  service_name        text NOT NULL,
  max_tracks          integer,
  status              text NOT NULL DEFAULT 'payment_pending' CHECK (status IN ('payment_pending', 'submitted', 'under_review', 'action_required', 'approved', 'processing', 'completed', 'rejected')),
  artist_name         text NOT NULL,
  legal_name          text NOT NULL DEFAULT '',
  email               text NOT NULL,
  phone               text NOT NULL DEFAULT '',
  country             text NOT NULL,
  record_label        text NOT NULL DEFAULT '',
  release_title       text NOT NULL,
  release_type        text NOT NULL CHECK (release_type IN ('single', 'ep', 'album')),
  primary_genre       text NOT NULL,
  secondary_genre     text NOT NULL DEFAULT '',
  release_date        date NOT NULL,
  language            text NOT NULL,
  explicit            boolean NOT NULL DEFAULT false,
  artist_bio          text NOT NULL DEFAULT '',
  artist_links        jsonb NOT NULL DEFAULT '{}'::jsonb,
  copyright_holder    text NOT NULL,
  rights_confirmed_at timestamptz NOT NULL,
  artwork_file_id     bigint REFERENCES files(id) ON DELETE SET NULL,
  artist_message      text NOT NULL DEFAULT '',
  action_message      text,
  rejection_reason    text,
  completion_note     text,
  revision            integer NOT NULL DEFAULT 1,
  submitted_at        timestamptz,
  completed_at        timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX distribution_status ON distribution_submissions (status, created_at DESC);
CREATE INDEX distribution_customer ON distribution_submissions (customer_id);

CREATE TABLE tracks (
  id                bigserial PRIMARY KEY,
  submission_id     bigint NOT NULL REFERENCES distribution_submissions(id) ON DELETE CASCADE,
  track_number      integer NOT NULL CHECK (track_number BETWEEN 1 AND 50),
  title             text NOT NULL,
  version           text NOT NULL DEFAULT '',
  primary_artist    text NOT NULL,
  featured_artists  text NOT NULL DEFAULT '',
  songwriters       text NOT NULL,
  producers         text NOT NULL DEFAULT '',
  isrc              text,
  explicit          boolean NOT NULL DEFAULT false,
  audio_file_id     bigint REFERENCES files(id) ON DELETE SET NULL,
  UNIQUE (submission_id, track_number)
);

CREATE TABLE submission_documents (
  submission_id  bigint NOT NULL REFERENCES distribution_submissions(id) ON DELETE CASCADE,
  file_id        bigint NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  label          text NOT NULL DEFAULT '',
  PRIMARY KEY (submission_id, file_id)
);

-- Contact form and "I need help" messages.
CREATE TABLE messages (
  id                 bigserial PRIMARY KEY,
  customer_id        bigint REFERENCES customers(id) ON DELETE SET NULL,
  name               text NOT NULL,
  email              text NOT NULL,
  phone              text NOT NULL DEFAULT '',
  topic              text NOT NULL DEFAULT 'general',
  subject            text NOT NULL DEFAULT '',
  body               text NOT NULL,
  related_reference  text NOT NULL DEFAULT '',
  status             text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'open', 'closed')),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX messages_status ON messages (status, created_at DESC);

CREATE TABLE faqs (
  id          bigserial PRIMARY KEY,
  question    text NOT NULL,
  answer      text NOT NULL,
  sort        integer NOT NULL DEFAULT 0,
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Internal notes on orders, submissions, requests, customers and messages. Never shown to customers.
CREATE TABLE notes (
  id           bigserial PRIMARY KEY,
  entity_type  text NOT NULL CHECK (entity_type IN ('order', 'submission', 'request', 'customer', 'message')),
  entity_id    bigint NOT NULL,
  body         text NOT NULL,
  author_id    bigint REFERENCES admin_users(id) ON DELETE SET NULL,
  author_name  text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notes_entity ON notes (entity_type, entity_id, created_at);

-- What happened, when, and who did it. Rows with public = true are shown to the customer on their
-- order or submission page (status changes and messages); everything else stays internal.
CREATE TABLE activity (
  id           bigserial PRIMARY KEY,
  entity_type  text NOT NULL CHECK (entity_type IN ('order', 'submission', 'request', 'customer', 'message')),
  entity_id    bigint NOT NULL,
  customer_id  bigint REFERENCES customers(id) ON DELETE SET NULL,
  kind         text NOT NULL CHECK (kind IN ('created', 'status', 'payment', 'message', 'customer_update', 'system')),
  from_value   text,
  to_value     text,
  note         text NOT NULL DEFAULT '',
  actor        text NOT NULL,
  public       boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX activity_entity ON activity (entity_type, entity_id, created_at);
CREATE INDEX activity_recent ON activity (created_at DESC);
CREATE INDEX activity_customer ON activity (customer_id, created_at DESC);

CREATE TABLE download_events (
  id          bigserial PRIMARY KEY,
  order_id    bigint NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  file_id     bigint REFERENCES files(id) ON DELETE SET NULL,
  ip_hash     text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX download_events_order ON download_events (order_id, created_at);

-- Outgoing email. dedupe_key makes every message exist once; ref_type/ref_id point at what it is about.
CREATE TABLE notifications (
  id               bigserial PRIMARY KEY,
  ref_type         text,
  ref_id           bigint,
  kind             text NOT NULL,
  recipient        text NOT NULL,
  subject          text,
  dedupe_key       text NOT NULL UNIQUE,
  send_at          timestamptz NOT NULL DEFAULT now(),
  status           text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'sent', 'failed', 'cancelled', 'skipped')),
  attempts         integer NOT NULL DEFAULT 0,
  max_attempts     integer NOT NULL DEFAULT 6,
  next_attempt_at  timestamptz,
  provider_id      text,
  last_error       text,
  payload          jsonb NOT NULL DEFAULT '{}'::jsonb,
  sent_at          timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_due ON notifications (status, send_at);
CREATE INDEX notifications_ref ON notifications (ref_type, ref_id);

CREATE TABLE rate_limits (
  key           text NOT NULL,
  window_start  timestamptz NOT NULL,
  count         integer NOT NULL DEFAULT 0,
  PRIMARY KEY (key, window_start)
);

CREATE TABLE job_runs (
  id           bigserial PRIMARY KEY,
  job          text NOT NULL,
  started_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz,
  ok           boolean,
  result       jsonb
);
CREATE INDEX job_runs_job ON job_runs (job, started_at DESC);
