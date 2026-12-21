# TLS / HTTPS Setup Guide

This document describes how to configure TLS termination for VacciChain in production.

## Overview

VacciChain enforces HTTPS in production via:
- **TLS 1.2+ only** (TLS 1.0/1.1 disabled)
- **HTTP → HTTPS redirect** (301 permanent)
- **HSTS header** with 1-year max-age and includeSubDomains
- **Automatic certificate renewal** via Let's Encrypt / Certbot
- **Verified TLS on every internal and outbound hop** (see
  [Production Traffic Paths & TLS Termination Boundaries](#production-traffic-paths--tls-termination-boundaries))

## Production Traffic Paths & TLS Termination Boundaries

This section documents every production traffic path, where TLS is terminated,
and which hops are protected by verified TLS. It is the reference for validating
that no sensitive traffic crosses the network in plaintext.

### Traffic path map

| # | Hop | Transport | TLS terminated at | Certificate validation |
|---|-----|-----------|-------------------|------------------------|
| 1 | Client browser → ALB (public edge) | HTTPS (TLS 1.2/1.3) | **AWS ALB** (ACM cert) | Client validates ALB cert against public CAs |
| 2 | Client browser → ALB (port 80) | HTTP | n/a — 301 redirect to HTTPS | n/a (no application data served) |
| 3 | ALB → `frontend` (nginx) target group | HTTP inside VPC | **ALB** (already terminated) | n/a — link is VPC-internal, restricted to ALB security group |
| 4 | `frontend` (nginx) → `backend` (API) | HTTPS (TLS 1.2+) | **backend** | nginx validates backend cert (`proxy_ssl_verify on`) |
| 5 | `backend` → PostgreSQL | TLS (`sslmode=verify-full`) | **PostgreSQL** | Backend validates server cert + hostname |
| 6 | `backend` → Redis | TLS (`rediss://`, `tls_reject_unauthorized=1`) | **Redis** | Backend validates server cert |
| 7 | `backend` → external providers (e.g. payment, email, SMS) | HTTPS (TLS 1.2+) | **Provider edge** | Backend validates provider cert against system CA bundle |
| 8 | `backend` → AWS services (S3, SES, etc.) | HTTPS (TLS 1.2+) | **AWS service edge** | SDK validates AWS certs against system CA bundle |
| 9 | Operator → AWS API (deploy, ACM, ALB config) | HTTPS (TLS 1.2+) | **AWS API edge** | AWS CLI validates certs against system CA bundle |

### TLS termination boundaries

- **Public edge (boundary 1):** TLS is terminated at the **AWS ALB** using an
  ACM-managed certificate. Nothing behind the ALB is reachable from the public
  internet; the target group security group only accepts traffic from the ALB
  security group.
- **Internal service boundary (boundary 2):** TLS is terminated at each
  internal service that accepts connections (`backend`, PostgreSQL, Redis).
  Internal links are **not** plaintext: nginx → backend, backend → PostgreSQL,
  and backend → Redis all use verified TLS.
- **Outbound boundary (boundary 3):** TLS is terminated at the external
  provider's edge. The backend validates the provider certificate on every
  outbound call.

### Verified TLS on internal links

All internal links use verified TLS — certificate validation is **on** and
cannot be turned off by environment variables or runtime configuration:

- **nginx → backend:** `proxy_ssl_verify on;` with `proxy_ssl_trusted_certificate`
  pointing at the internal CA bundle, and `proxy_ssl_name` set to the backend
  service hostname so the certificate's SAN is checked.
- **backend → PostgreSQL:** connection string uses `sslmode=verify-full`, which
  validates both the certificate chain and the hostname. `sslmode=require`,
  `prefer`, `allow`, and `disable` are rejected at startup in production.
- **backend → Redis:** connection uses `rediss://` with
  `tls_reject_unauthorized=1` (the default). Plain `redis://` is rejected at
  startup in production.
- **backend → external providers:** outbound HTTP clients use the system CA
  bundle and never disable verification.

### How certificate validation is enforced

Certificate validation is enforced **centrally in code and configuration**, not
by per-deployment flags:

1. **No runtime kill-switch.** There is no environment variable, config key, or
   CLI flag that disables TLS verification. Attempts to set values such as
   `NODE_TLS_REJECT_UNAUTHORIZED=0`, `PYTHONHTTPSVERIFY=0`,
   `CURL_INSECURE=1`, or `TLS_SKIP_VERIFY=true` are ignored and logged as a
   security warning at startup.
2. **Startup validation.** In production (`NODE_ENV=production` / `APP_ENV=production`),
   the backend refuses to start if any internal connection string requests a
   non-verifying TLS mode (e.g. `sslmode=require`, `redis://`, or an HTTP
   provider URL).
3. **Central TLS module.** All outbound HTTP clients are constructed through a
   single shared TLS module that pins `rejectUnauthorized: true` (Node) /
   `verify=True` (Python) and loads the system CA bundle. Individual call sites
   cannot override this.
4. **Custom CA support.** Private PKI certificates are trusted by adding the CA
   to the system trust store / `NODE_EXTRA_CA_CERTS` — never by disabling
   verification.
5. **CI guard.** A test asserts that no source file sets
   `rejectUnauthorized: false`, `verify=False`, `InsecureSkipVerify: true`, or
   `NODE_TLS_REJECT_UNAUTHORIZED=0`, so regressions fail the build.

### Validating the boundaries

```bash
# 1. Public edge: ALB serves a valid ACM certificate
echo | openssl s_client -connect vaccichain.example.com:443 \
  -servername vaccichain.example.com 2>/dev/null \
  | openssl x509 -noout -subject -issuer -dates

# 2. Internal hop: nginx → backend uses verified TLS
docker compose exec frontend nginx -T | grep -E 'proxy_ssl_(verify|name|trusted_certificate)'
# Expected: proxy_ssl_verify on; proxy_ssl_name <backend-host>;

# 3. Backend → PostgreSQL uses verify-full
docker compose exec backend printenv DATABASE_URL | grep -q 'sslmode=verify-full'

# 4. Backend → Redis uses TLS with verification
docker compose exec backend printenv REDIS_URL | grep -q '^rediss://'

# 5. Runtime kill-switch is ignored (should log a warning, not disable TLS)
docker compose run --rm -e NODE_TLS_REJECT_UNAUTHORIZED=0 backend node -e \
  "console.log(process.env.NODE_TLS_REJECT_UNAUTHORIZED)"
# Expected: startup warning logged; outbound TLS still verified
```

## Prerequisites

- A registered domain name pointing to your server's public IP
- Ports 80 and 443 open in your firewall
- Docker and Docker Compose installed

## Option 1: Let's Encrypt (Recommended)

### Initial Certificate Issuance

1. **Update nginx.conf** with your domain:
   ```bash
   # Replace server_name _ with your actual domain
   sed -i 's/server_name _;/server_name vaccichain.example.com;/' frontend/nginx.conf
   ```

2. **Obtain certificate** (interactive):
   ```bash
   docker compose run --rm certbot certonly \
     --webroot \
     --webroot-path=/var/www/certbot \
     --email admin@example.com \
     --agree-tos \
     --no-eff-email \
     -d vaccichain.example.com
   ```

3. **Start services**:
   ```bash
   docker compose up -d
   ```

### Automatic Renewal

The `certbot` service runs a renewal check every 12 hours. Certificates are renewed automatically 30 days before expiry.

To force a renewal test:
```bash
docker compose exec certbot certbot renew --dry-run
```

### Certificate Locations

Certificates are stored in `./certs/` (mounted from `/etc/letsencrypt` in the certbot container):
- `./certs/live/<domain>/fullchain.pem` → nginx `ssl_certificate`
- `./certs/live/<domain>/privkey.pem` → nginx `ssl_certificate_key`

Update `frontend/nginx.conf` if your paths differ:
```nginx
ssl_certificate     /etc/nginx/certs/live/vaccichain.example.com/fullchain.pem;
ssl_certificate_key /etc/nginx/certs/live/vaccichain.example.com/privkey.pem;
```

## Option 2: Custom Certificates

If using your own PKI or a commercial CA:

1. **Place certificates** in `./certs/`:
   ```
   ./certs/
   ├── fullchain.pem  # Certificate + intermediate chain
   └── privkey.pem    # Private key
   ```

2. **Set permissions**:
   ```bash
   chmod 600 ./certs/privkey.pem
   chmod 644 ./certs/fullchain.pem
   ```

3. **Update docker-compose.yml** to remove the certbot service (optional).

4. **Start services**:
   ```bash
   docker compose up -d
   ```

## Option 3: AWS ALB with Managed Certificate (ACM) — Production Default

Production terminates public HTTP(S) at an AWS Application Load Balancer using a
certificate managed by **AWS Certificate Manager (ACM)**. ACM issues the
certificate, renews it automatically before expiry, and requires no manual
renewal jobs or certbot containers.

### 1. Request the certificate (DNS validation)

1. **Request a public certificate** in ACM for your domain (and `*.` wildcard if needed):
   ```bash
   aws acm request-certificate \
     --domain-name vaccichain.example.com \
     --validation-method DNS \
     --subject-alternative-names www.vaccichain.example.com
   ```
2. **Create the DNS validation record** shown in the ACM console (or via
   `aws acm describe-certificate`). If DNS is hosted in Route 53, use
   "Create records in Route 53" for one-click validation.
3. **Wait for status `ISSUED`**:
   ```bash
   aws acm describe-certificate \
     --certificate-arn <cert-arn> \
     --query 'Certificate.Status'
   # Expected: "ISSUED"
   ```

ACM renews the certificate automatically as long as the DNS validation record
remains in place — do not delete it. No renewal cron or certbot service is needed.

### 2. Configure the ALB listeners

- **HTTPS listener (443)**: attach the ACM certificate and set the security policy
  to a modern policy, e.g. `ELBSecurityPolicy-TLS13-1-2-2021-06`
  (TLS 1.3 + TLS 1.2, forward-secret ciphers only; TLS 1.0/1.1 disabled).
- **HTTP listener (80)**: do **not** forward to the target group. Instead add a
  rule that redirects all traffic to HTTPS:
  ```
  Default action: Redirect
    Protocol: HTTPS
    Port: 443
    Status code: HTTP_301
  ```
  This makes plaintext application traffic explicitly redirected rather than served.

Example (AWS CLI):
```bash
# HTTPS listener with managed cert + modern policy
aws elbv2 create-listener \
  --load-balancer-arn <alb-arn> \
  --protocol HTTPS --port 443 \
  --certificates CertificateArn=<cert-arn> \
  --ssl-policy ELBSecurityPolicy-TLS13-1-2-2021-06 \
  --default-actions Type=forward,TargetGroupArn=<tg-arn>

# HTTP listener that redirects to HTTPS
aws elbv2 create-listener \
  --load-balancer-arn <alb-arn> \
  --protocol HTTP --port 80 \
  --default-actions '[{"Type":"redirect","RedirectConfig":{"Protocol":"HTTPS","Port":"443","StatusCode":"HTTP_301"}}]'
```

### 3. Application (nginx) behind the ALB

1. **Update nginx.conf** to listen on port 80 only (remove the HTTPS server block);
   TLS is terminated at the ALB.
2. **Trust X-Forwarded-Proto** header from the load balancer:
   ```nginx
   # In each proxy_pass location:
   proxy_set_header X-Forwarded-Proto $http_x_forwarded_proto;
   ```
3. **Verify HSTS** is set by the load balancer (or add it to nginx).
4. **Restrict the target group** so instances only accept traffic from the ALB
   security group (no direct public access on 80/443).

## Verification

### 1. Check HTTPS redirect
```bash
curl -I http://vaccichain.example.com
# Expected: HTTP/1.1 301 Moved Permanently
# Location: https://vaccichain.example.com/
```

### 2. Check TLS version
```bash
openssl s_client -connect vaccichain.example.com:443 -tls1_1
# Expected: handshake failure (TLS 1.1 disabled)

openssl s_client -connect vaccichain.example.com:443 -tls1_2
# Expected: successful connection
```

### 3. Check HSTS header
```bash
curl -I https://vaccichain.example.com
# Expected: Strict-Transport-Security: max-age=31536000; includeSubDomains; preload
```

### 4. Verify the managed certificate (ACM)

```bash
# Certificate is issued and not expired
aws acm describe-certificate \
  --certificate-arn <cert-arn> \
  --query 'Certificate.{Status:Status,NotAfter:NotAfter,Domain:DomainName}'
# Expected: Status "ISSUED", NotAfter in the future

# Certificate served by the ALB matches the ACM certificate
echo | openssl s_client -connect vaccichain.example.com:443 -servername vaccichain.example.com 2>/dev/null \
  | openssl x509 -noout -subject -issuer -dates
# Expected: subject CN=vaccichain.example.com, issuer Amazon, notAfter in the future
```

### 5. Verify TLS policy enforcement (ALB)

```bash
# TLS 1.0 / 1.1 must fail (disabled by the security policy)
openssl s_client -connect vaccichain.example.com:443 -tls1_1
# Expected: handshake failure

# TLS 1.2 / 1.3 must succeed
openssl s_client -connect vaccichain.example.com:443 -tls1_2
openssl s_client -connect vaccichain.example.com:443 -tls1_3
# Expected: successful connection
```

### 6. SSL Labs test
Visit [SSL Labs](https://www.ssllabs.com/ssltest/) and enter your domain. Target grade: **A** or **A+**.

## Security Considerations

- **Private key protection**: Never commit `privkey.pem` to version control. Use `.gitignore` or secrets management.
- **Certificate expiry**: Monitor expiry dates. Let's Encrypt certs expire after 90 days.
- **HSTS preload**: After 1 year of stable HTTPS, submit your domain to the [HSTS preload list](https://hstspreload.org/).
- **OCSP stapling**: Enabled by default in `nginx.conf` for faster TLS handshakes.
- **Certificate validation cannot be disabled at runtime**: There is no
  environment variable or config flag that turns off TLS verification. Setting
  `NODE_TLS_REJECT_UNAUTHORIZED=0`, `PYTHONHTTPSVERIFY=0`, or similar is
  ignored and logged. To trust a private CA, add it to the system trust store
  (or `NODE_EXTRA_CA_CERTS`) — never disable verification.
- **Internal traffic is encrypted**: nginx → backend, backend → PostgreSQL, and
  backend → Redis all use verified TLS. Plaintext internal links are rejected
  at startup in production.
- **No plaintext forwarding at the edge**: The ALB HTTP listener only issues a
  301 redirect; it never forwards plaintext to the target group.

## Troubleshooting

### "Certificate not found" error
- Ensure `./certs/fullchain.pem` and `./certs/privkey.pem` exist.
- Check file permissions (nginx user must be able to read them).
- Verify volume mount in `docker-compose.yml`.

### HTTPS not working
- Check firewall rules (port 443 must be open).
- Verify DNS points to your server's public IP.
- Check nginx logs: `docker compose logs frontend`

### Certificate renewal fails
- Ensure port 80 is accessible (required for ACME challenge).
- Check certbot logs: `docker compose logs certbot`
- Verify `/.well-known/acme-challenge/` is served correctly:
  ```bash
  curl http://vaccichain.example.com/.well-known/acme-challenge/test
  ```

## Production Checklist

- [ ] Domain DNS configured
- [ ] Firewall allows ports 80 and 443
- [ ] ACM certificate issued (status `ISSUED`) with DNS validation record retained
- [ ] ALB HTTPS listener (443) uses the ACM certificate
- [ ] ALB security policy is modern (e.g. `ELBSecurityPolicy-TLS13-1-2-2021-06`)
- [ ] HTTP listener (80) redirects to HTTPS (301) — no plaintext forwarding
- [ ] HSTS header present with 1-year max-age
- [ ] TLS 1.2+ enforced (1.0/1.1 disabled)
- [ ] SSL Labs grade A or A+
- [ ] Certificate auto-renewal confirmed (ACM managed; DNS validation record present)
- [ ] Private key secured (not in git)
- [ ] Monitoring alerts for certificate expiry (ACM expiry CloudWatch alarm)
- [ ] Internal links use verified TLS (nginx → backend, backend → PostgreSQL, backend → Redis)
- [ ] Outbound provider calls use verified TLS against the system CA bundle
- [ ] No runtime configuration disables certificate validation (CI guard passing)
- [ ] Traffic path map in this document reviewed against the deployed topology

## References

- [AWS Certificate Manager Documentation](https://docs.aws.amazon.com/acm/)
- [ALB HTTPS Listeners & Security Policies](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/create-https-listener.html)
- [Let's Encrypt Documentation](https://letsencrypt.org/docs/)
- [Mozilla SSL Configuration Generator](https://ssl-config.mozilla.org/)
- [OWASP TLS Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Transport_Layer_Protection_Cheat_Sheet.html)
- [PostgreSQL SSL Modes](https://www.postgresql.org/docs/current/libpq-ssl.html)
- [Node.js TLS Options (`rejectUnauthorized`)](https://nodejs.org/api/tls.html)
