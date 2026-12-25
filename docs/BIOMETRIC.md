# Attendance devices (eSSL / ZKTeco)

Fingerprint, face and card machines send each scan straight to Trawerse ERP. The eSSL desktop or web software isn't
needed for this.

```
person scans ─▶ machine ─HTTP(S)─▶ /iclock/cdata ─▶ AttendancePunch (raw) ─▶ AttendanceRecord ─▶ attendance, payroll
                 (it calls us; we never call it)      who may send, dedupe      shift, late, half day
```

## Setting it up

1. **Switch it on:** Settings → Features → *Attendance devices*. Until then `/iclock/` answers 404.
2. **Point the machine here:** Menu → Comm. → Cloud Server Setting (or ADMS). Settings → Attendance devices shows the
   address, port and HTTPS setting to enter. Menu names vary by model. Note the old values first: a machine sends to
   one server only, so it stops sending to its current one.
3. **Approve it:** the machine appears as *Needs approval*. Compare the serial number with its sticker, then approve.
   Punches made before the approval date are skipped; change *Count punches from* first if you want older ones.
4. **Link people:** connect each user number on the machine to a person. Punches already received are then counted.
5. **Test:** scan a finger and check *Latest punches*, then the Attendance page.

Fingerprints are still enrolled on the machine itself.

**Testing on your own computer:** the Next.js port (3005) doesn't forward `/iclock/`. Run Django with
`runserver 0.0.0.0:8000`, add the computer's LAN address to `DJANGO_ALLOWED_HOSTS`, and point the machine at port 8000.

## Authentication

The push protocol has **no real authentication**: no password, key or signature. A machine only states its serial
number, which is printed on it and can be copied. Someone who knows an approved serial number and can reach the
endpoint could send false punches. What limits that:

| Control | Effect |
|---|---|
| Approval | Unknown serial numbers are refused; at most 20 wait for approval at a time |
| Allowed internet addresses (per device) | Punches are taken only from the office's address. **The strongest control: use it wherever the office has a fixed IP** |
| HTTPS | Protects the traffic, on machines that support it |
| Block | Stops a lost or replaced machine at once |
| Raw punch list and audit log | Every scan and every settings change can be traced |
| HR corrections win | A corrected day is never changed by a later punch |

The endpoint can only add punches. It returns no employee data. Fingerprints, faces and photos are not requested, and
are discarded if a machine sends them. Without a fixed IP, a VPN between the office and the server is the alternative.

## Machines that can't do HTTPS

Older models only speak plain HTTP and don't follow redirects. Open a separate port that serves nothing but `/iclock/`:

```nginx
server {
    listen 8081;
    server_name erp.example.com;
    # allow 203.0.113.7; deny all;      # the office's fixed address
    client_max_body_size 2M;
    location /iclock/ {
        proxy_pass http://fyndbiz_api;
        proxy_set_header Host erp.example.com;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
    location / { return 404; }
}
```

`Host` must be a name in `DJANGO_ALLOWED_HOSTS`. Set `DEVICE_PUSH_URL=http://erp.example.com:8081` so the settings page
shows the right address, and open the port in the firewall, ideally only to the office. Plain HTTP can be read and
altered on the way.

**Existing Hetzner server:** the live Nginx file isn't updated by a deploy. Add `iclock` to its
`location ~ ^/(api|admin|iclock)/` line, then run `nginx -t && systemctl reload nginx`. With Caddy the path is already
in `deploy/Caddyfile`.

## How punches become attendance

- First punch = check-in, last = check-out. *Entry only* and *Exit only* machines count for one side only.
- A second scan within 30 minutes of arriving is a repeat, not leaving (Settings → Attendance devices → Rules).
- The working day turns over halfway between shifts, so a 06:00 exit from a night shift closes the previous day.
- Late and half-day rules are the same as for app check-ins. A check-in made in the app is merged with the punches.
- Someone who forgets to scan out has no check-out; HR corrects it as before. Days without punches aren't marked absent
  automatically.
- If the server is down or refuses, the machine gets an error, keeps its punches and sends them again. Duplicates are
  ignored.
- *Resend old punches* asks the machine for its whole memory again at its next restart.

## Notifications

- **The person** is told when a scan becomes their check-in or check-out. Every later scan moves the check-out, so
  scanning out for lunch also says "Checked out".
- **HR** (everyone who can correct attendance company-wide) is told when a number with no person linked scans, once per
  number per day.
- Scans that arrive more than 15 minutes late (machine offline, *Resend old punches*) notify nobody.
- Someone who isn't registered on the machine is rejected by it. No scan is sent, so the ERP can't report it.

Everyone can switch these off, or add email, under Notifications (*Attendance*).

## Linked to the wrong person

Remove the link and tick *This was the wrong person*, then link the number to the right one. The scans move across and
both people's days are worked out again, except days HR has corrected. Without the tick, past attendance stays: use
that when a number is passed on to a new joiner.

## Code

`apps/attendance/biometric.py` (rules), `device_views.py` (endpoint and setup API), `tests/test_biometric.py`.
