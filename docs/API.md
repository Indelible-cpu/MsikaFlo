# API Specification & Edge Endpoint Reference
## MsikaFlo — REST Endpoints, Edge Handlers & Security

**Document Reference:** API-MSIKAFLO-2026-V2.5  
**Version:** 2.5.1  
**Protocol:** HTTPS / TLS 1.3  
**Base URLs:**  
- Production Edge API: `https://msikaflo-passkeys.dicksonpetroj1.workers.dev`  
- Operational API Gateway: `https://jef-erp-backend.dicksonpetroj1.workers.dev`  
**Date:** November 2026  

---

## 1. Authentication & Security Architecture

All protected endpoints require an `Authorization` HTTP header supplying a cryptographically signed JSON Web Token (JWT):

```http
Authorization: Bearer <jwt_session_token>
```

### Response Status Conventions:
- `200 OK`: Request succeeded.
- `201 Created`: Resource successfully provisioned.
- `400 Bad Request`: Validation failure or malformed payload.
- `401 Unauthorized`: Missing or invalid Bearer token.
- `403 Forbidden`: Insufficient role permissions (`ADMIN` required).
- `429 Too Many Requests`: Rate limit threshold exceeded (100 req/min per IP).

---

## 2. Public Storefront & Communications Endpoints

### 2.1 Submit Contact Inquiry
- **Route:** `POST /api/contact`
- **Access:** Public (Protected by honeypot and reCAPTCHA)
- **Request Headers:** `Content-Type: application/json`
- **Request Schema:**
  ```json
  {
    "name": "Chisomo Bandah",
    "email": "chisomo@example.com",
    "phone": "+265991234567",
    "message": "Inquiry regarding bulk reams of paper pricing.",
    "website_url_hp": "",
    "recaptchaToken": "03AFcWeA7..."
  }
  ```
- **cURL Example:**
  ```bash
  curl -X POST https://jef-erp-backend.dicksonpetroj1.workers.dev/api/contact \
    -H "Content-Type: application/json" \
    -d '{
      "name": "Chisomo Bandah",
      "email": "chisomo@example.com",
      "phone": "+265991234567",
      "message": "Bulk order request",
      "website_url_hp": "",
      "recaptchaToken": "VALID_TOKEN"
    }'
  ```
- **Response `200 OK`:**
  ```json
  {
    "success": true,
    "message": "Inquiry successfully received and routed to branch staff."
  }
  ```

### 2.2 Newsletter & WhatsApp Storefront Subscription
- **Route:** `POST /api/newsletter`
- **Access:** Public
- **Request Schema:**
  ```json
  {
    "email": "customer@gmail.com",
    "phone": "+265888123456",
    "channelPreference": "WHATSAPP"
  }
  ```
- **Response `201 Created`:**
  ```json
  {
    "status": "subscribed",
    "subscriberId": "sub_98fbc12a"
  }
  ```

---

## 3. Administrative Management Endpoints (`/api/admin/*`)

### 3.1 List System Users & Roles
- **Route:** `GET /api/admin/users`
- **Access:** `ADMIN` Role Required
- **cURL Example:**
  ```bash
  curl -X GET https://jef-erp-backend.dicksonpetroj1.workers.dev/api/admin/users \
    -H "Authorization: Bearer YOUR_ADMIN_TOKEN"
  ```
- **Response `200 OK`:**
  ```json
  {
    "users": [
      {
        "id": "usr_01",
        "email": "alinane@msikaflo.mw",
        "name": "Alinane Phiri",
        "role": "ADMIN",
        "branchId": "branch_central",
        "passkeysRegistered": 2
      }
    ]
  }
  ```

### 3.2 Dispatch Promotional BCC Broadcast
- **Route:** `POST /api/admin/broadcast`
- **Access:** `ADMIN` Role Required
- **Request Schema:**
  ```json
  {
    "audience": "ALL_CUSTOMERS",
    "subject": "Holiday Stationery Discount Specials",
    "content": "Enjoy 15% off all printing supplies this week at MsikaFlo.",
    "channels": ["EMAIL_BCC", "WHATSAPP"]
  }
  ```

---

## 4. FIDO2 / WebAuthn Biometric Edge Endpoints

The dedicated Cloudflare Edge Worker (`passkey-worker`) handles biometric challenge generation and credential registration:

### 4.1 Generate Authentication Options
- **Route:** `GET /api/passkey/generate-options?email={userEmail}`
- **Response `200 OK`:**
  ```json
  {
    "challenge": "base64UrlEncodedChallengeString",
    "rpId": "msikaflo.firebaseapp.com",
    "timeout": 60000,
    "userVerification": "preferred",
    "allowCredentials": [
      {
        "id": "credentialIdBase64",
        "type": "public-key"
      }
    ]
  }
  ```

### 4.2 Verify Authentication Signature
- **Route:** `POST /api/passkey/verify-authentication`
- **Payload:** Full WebAuthn `PublicKeyCredential` object containing clientDataJSON, authenticatorData, and cryptographic signature.
- **Response `200 OK`:**
  ```json
  {
    "verified": true,
    "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
    "user": {
      "id": "usr_01",
      "email": "admin@msikaflo.mw",
      "role": "ADMIN"
    }
  }
  ```
