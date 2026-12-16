# PrintHub Cloud (Render + FastAPI + PostgreSQL)

## Deployment auf Render (Schritt-für-Schritt)

1. Laden Sie das Repository zu GitHub/GitLab hoch (mit `render.yaml` im Hauptverzeichnis).
2. Öffnen Sie **Render Dashboard → Blueprints → New Blueprint Instance** und wählen Sie das Repository aus.
3. Render erstellt automatisch:
   - PostgreSQL-Datenbank (`printhub-db`)
   - Docker Web Service (`printhub-cloud`) mit Health-Check `/healthz` und automatischer Migration beim Start.
4. Setzen Sie in Render unter **Environment** zusätzlich `ALLOWED_ORIGINS` auf Ihre Domain (z. B. `https://printhub.ihre-domain.de`).
5. Öffnen Sie die URL im Browser und richten Sie das Administrator-Konto ein.

## Cloudflare-Proxy aktivieren (Eigene Domain)

1. Fügen Sie eine eigene Domain in Render (*Settings → Custom Domains*) hinzu.
2. Legen Sie bei Cloudflare einen `CNAME`-Eintrag auf die Render-Domain an und aktivieren Sie die **Orange Cloud (Proxied)**.
3. Stellen Sie SSL/TLS auf **Full (strict)** und setzen Sie in Render `CLOUDFLARE_PROXIED=true`.
4. Hinweis: Cloudflare-Proxy funktioniert nur mit einer eigenen Domain, nicht vor einer `*.onrender.com`-Standarddomain.
