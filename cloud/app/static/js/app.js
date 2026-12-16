// PrintHub Cloud Vanilla JS Frontend (CSRF-geschützt, XSS-sicher, ohne Geheimnisse im Client)
(() => {
  let csrfToken = '';
  let currentUser = null;
  let activeView = 'dashboard';
  let flashMsg = null; // { type: 'ok'|'err', text: string }
  let revealedSecret = null;
  let totpSetupData = null;

  const root = document.getElementById('ph-root');

  const NAV_ITEMS = [
    ['dashboard', 'Dashboard'],
    ['print', 'Drucken'],
    ['documents', 'Dokumente'],
    ['designer', 'Beleg-Designer'],
    ['queue', 'Druckwarteschlange'],
    ['history', 'Druckverlauf'],
    ['templates', 'Vorlagen'],
    ['api', 'API & Integrationen'],
    ['devices', 'Geräte'],
    ['settings', 'Einstellungen'],
    ['security', 'Sicherheit'],
  ];

  // Beleg-Designer Zustand
  let designerState = {
    header: 'LAGER & INVENTAR',
    companyName: 'PrintHub GmbH',
    paperWidthMm: 80,
    items: [
      { name: 'Thermopapier 80mm', qty: 2, price: 3.5 },
      { name: 'USB-Scanner Modul', qty: 1, price: 49.0 },
    ],
    qrValue: 'PH-BON-2026-001',
    barcodeType: 'code128',
    barcodeValue: 'INV2026001',
    footer: 'Vielen Dank! Alle Preise inkl. MwSt.',
    showDate: true,
    autoCut: true,
  };

  function esc(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function statusClass(status) {
    if (status === 'Online' || status === 'Erfolgreich' || status === 'Bereit' || status === 'Konvertiert') return 'ph-status-ok';
    if (status === 'Fehlgeschlagen' || status === 'Fehler' || status === 'Papierende' || status === 'Offline') return 'ph-status-err';
    if (status === 'Unklar' || status === 'Wartend' || status === 'Wird gedruckt' || status === 'Wird verarbeitet') return 'ph-status-warn';
    return '';
  }

  function fmtDate(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    return d.toLocaleString('de-DE');
  }

  async function api(url, opts = {}) {
    const headers = Object.assign({}, opts.headers || {});
    const method = (opts.method || 'GET').toUpperCase();
    if (csrfToken && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
      headers['X-CSRF-Token'] = csrfToken;
    }
    if (opts.json !== undefined) {
      headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(opts.json);
      delete opts.json;
    }
    const res = await fetch(url, Object.assign({ credentials: 'same-origin', headers }, opts));
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401 && url !== '/api/auth/login') {
        currentUser = null;
      }
      const err = new Error(data.detail || data.error || `HTTP ${res.status}`);
      err.data = data;
      throw err;
    }
    return data;
  }

  function setFlash(type, text) {
    flashMsg = { type, text };
  }

  function renderAuth(configured) {
    root.innerHTML = `
      <div class="ph-card" style="max-width:420px;margin:auto;">
        <div class="ph-brand" style="padding-left:0;"><span class="ph-brand-dot">P</span> PrintHub Cloud</div>
        <h2 style="margin-top:0;">${configured ? 'Anmeldung' : 'Administrator einrichten'}</h2>
        <p class="ph-subtitle" style="margin-bottom:16px;">
          ${configured ? 'Melden Sie sich mit Ihrem PrintHub-Konto an.' : 'Erstellen Sie das erste Administratorkonto für diese Cloud-Instanz.'}
        </p>
        <form id="auth-form">
          <label class="ph-label" for="f-email">E-Mail</label>
          <input class="ph-input" id="f-email" type="email" placeholder="admin@firma.de" required>
          ${configured ? '' : '<label class="ph-label" for="f-name">Anzeigename</label><input class="ph-input" id="f-name" type="text" placeholder="Administrator" required>'}
          <label class="ph-label" for="f-pw">Passwort</label>
          <input class="ph-input" id="f-pw" type="password" placeholder="Mindestens 10 Zeichen" required>
          ${configured ? '<label class="ph-label" for="f-totp">2FA-Code (falls aktiviert)</label><input class="ph-input" id="f-totp" type="text" placeholder="6-stelliger Code">' : ''}
          <div id="auth-err" class="ph-alert ph-alert-err" style="display:none;"></div>
          <button class="ph-btn" type="submit" style="width:100%;justify-content:center;">${configured ? 'Anmelden' : 'Konto erstellen'}</button>
        </form>
      </div>`;

    document.getElementById('auth-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = document.getElementById('auth-err');
      errBox.style.display = 'none';
      try {
        const body = {
          email: document.getElementById('f-email').value,
          password: document.getElementById('f-pw').value,
        };
        if (!configured) body.display_name = document.getElementById('f-name').value;
        else body.totp_code = document.getElementById('f-totp')?.value || '';
        const res = await api(configured ? '/api/auth/login' : '/api/auth/setup', { method: 'POST', json: body });
        csrfToken = res.csrf_token;
        currentUser = res.user;
        await renderApp();
      } catch (err) {
        errBox.textContent = err.message;
        errBox.style.display = 'block';
      }
    });
  }

  function renderThermalReceiptHtml(state) {
    const subtotal = state.items.reduce((sum, it) => sum + (Number(it.qty) || 0) * (Number(it.price) || 0), 0);
    const widthCls = Number(state.paperWidthMm) === 58 ? 'ph-paper-58' : 'ph-paper-80';
    return `
      <div class="ph-paper-wrap">
        <div class="ph-paper ${widthCls}">
          <div style="text-align:center;font-weight:700;font-size:15px;">${esc(state.companyName)}</div>
          <div style="text-align:center;font-weight:700;margin-top:2px;">${esc(state.header)}</div>
          ${state.showDate ? `<div style="text-align:center;font-size:11px;color:#52525b;margin-top:2px;">${esc(new Date().toLocaleString('de-DE'))}</div>` : ''}
          <hr class="ph-paper-hr">
          ${state.items
            .map(
              (it) => `<div style="display:flex;justify-content:space-between;gap:8px;">
                <span>${esc(it.qty)}x ${esc(it.name)}</span>
                <span>${((Number(it.qty) || 0) * (Number(it.price) || 0)).toFixed(2)} €</span>
              </div>`
            )
            .join('')}
          <hr class="ph-paper-hr">
          <div style="display:flex;justify-content:space-between;font-weight:700;font-size:13px;">
            <span>GESAMT</span>
            <span>${subtotal.toFixed(2)} €</span>
          </div>
          ${state.qrValue ? `<div style="text-align:center;margin-top:10px;border:1px solid #d4d4d8;padding:6px;font-size:11px;">[QR-Code: ${esc(state.qrValue)}]</div>` : ''}
          ${state.barcodeValue ? `<div style="text-align:center;margin-top:6px;letter-spacing:2px;font-size:11px;">||| ${esc(state.barcodeValue)} ||| (${esc(state.barcodeType)})</div>` : ''}
          <hr class="ph-paper-hr">
          <div style="text-align:center;font-size:11px;">${esc(state.footer)}</div>
          ${state.autoCut ? `<div style="text-align:center;font-size:10px;color:#71717a;margin-top:8px;">--- Papierschnitt ---</div>` : ''}
        </div>
      </div>`;
  }

  async function renderSection() {
    if (activeView === 'dashboard') {
      const data = await api('/api/v1/dashboard');
      const printer = data.printers[0];
      const device = data.devices[0];
      return `
        <div class="ph-header">
          <div>
            <h1 class="ph-title">Dashboard</h1>
            <p class="ph-subtitle">Echtzeit-Status Ihrer Cloud-Warteschlange und gekoppelten Raspberry-Pi-Druckserver.</p>
          </div>
          <button class="ph-btn" id="btn-test-print">Testseite drucken</button>
        </div>
        <div class="ph-grid ph-grid-4" style="margin-bottom:16px;">
          <div class="ph-card" style="margin:0;">
            <div class="ph-kpi-label">Druckerstatus</div>
            <div class="ph-kpi-val ${statusClass(printer?.status || 'Offline')}">${esc(printer?.status || 'Offline')}</div>
            <div class="ph-subtitle">${esc(printer ? `${printer.model} (${printer.interface_type})` : 'Kein Drucker gekoppelt')}</div>
          </div>
          <div class="ph-card" style="margin:0;">
            <div class="ph-kpi-label">Raspberry Pi</div>
            <div class="ph-kpi-val ${statusClass(device?.status || 'Offline')}">${esc(device?.status || 'Offline')}</div>
            <div class="ph-subtitle">Letzter Kontakt: ${esc(fmtDate(device?.last_seen_at))}</div>
          </div>
          <div class="ph-card" style="margin:0;">
            <div class="ph-kpi-label">Aktive / Wartende Aufträge</div>
            <div class="ph-kpi-val">${data.counts.wartend + data.counts.aktiv}</div>
            <div class="ph-subtitle">Wartend: ${data.counts.wartend} · Unklar: ${data.counts.unklar}</div>
          </div>
          <div class="ph-card" style="margin:0;">
            <div class="ph-kpi-label">Erfolgreich / Fehler</div>
            <div class="ph-kpi-val">${data.counts.erfolgreich} / ${data.counts.fehlgeschlagen}</div>
            <div class="ph-subtitle">Gesamt: ${data.counts.total} Aufträge</div>
          </div>
        </div>
        <div class="ph-grid ph-grid-2">
          <div class="ph-card">
            <h3 style="margin-top:0;">Letzte Druckaufträge</h3>
            <div class="ph-table-wrap">
              <table class="ph-table">
                <thead><tr><th>Titel</th><th>Typ</th><th>Status</th><th>Erstellt</th></tr></thead>
                <tbody>
                  ${data.recent_jobs.length ? data.recent_jobs.map((j) => `
                    <tr>
                      <td>${esc(j.title)}</td>
                      <td>${esc(j.job_type)}</td>
                      <td><span class="ph-status ${statusClass(j.status)}">${esc(j.status)}</span></td>
                      <td>${esc(fmtDate(j.created_at))}</td>
                    </tr>`).join('') : '<tr><td colspan="4" style="color:var(--muted);">Noch keine Druckaufträge vorhanden.</td></tr>'}
                </tbody>
              </table>
            </div>
          </div>
          <div class="ph-card">
            <h3 style="margin-top:0;">Letzte Aktivitäten (Audit)</h3>
            <div class="ph-table-wrap">
              <table class="ph-table">
                <thead><tr><th>Aktion</th><th>Akteur</th><th>Zeitpunkt</th></tr></thead>
                <tbody>
                  ${data.recent_audits.length ? data.recent_audits.map((a) => `
                    <tr>
                      <td>${esc(a.action)}</td>
                      <td>${esc(a.actor_type)} #${esc(a.actor_id)}</td>
                      <td>${esc(fmtDate(a.created_at))}</td>
                    </tr>`).join('') : '<tr><td colspan="3" style="color:var(--muted);">Keine Aktivitäten protokolliert.</td></tr>'}
                </tbody>
              </table>
            </div>
          </div>
        </div>`;
    }

    if (activeView === 'print') {
      return `
        <div class="ph-header">
          <div>
            <h1 class="ph-title">Universelles Drucken</h1>
            <p class="ph-subtitle">Freier Text, formatierte Mitteilungen, Barcodes und QR-Codes über die Warteschlange senden.</p>
          </div>
        </div>
        <div class="ph-grid ph-grid-2">
          <form class="ph-card" id="form-text-print">
            <h3 style="margin-top:0;">Freien / Formatierten Text drucken</h3>
            <label class="ph-label" for="tp-title">Auftragstitel</label>
            <input class="ph-input" id="tp-title" value="Lagerhinweis" required>
            <label class="ph-label" for="tp-heading">Überschrift (optional)</label>
            <input class="ph-input" id="tp-heading" placeholder="z. B. WARENEINGANG">
            <label class="ph-label" for="tp-text">Textinhalt</label>
            <textarea class="ph-textarea" id="tp-text" placeholder="Ihr Drucktext..." required></textarea>
            <div style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:12px;">
              <label><input type="checkbox" id="tp-bold"> Fett</label>
              <label><input type="checkbox" id="tp-center"> Zentriert</label>
              <label><input type="checkbox" id="tp-hr" checked> Trennlinie</label>
              <label><input type="checkbox" id="tp-cut" checked> Abschneiden</label>
            </div>
            <label class="ph-label" for="tp-copies">Kopien</label>
            <input class="ph-input" id="tp-copies" type="number" min="1" max="20" value="1">
            <button class="ph-btn" type="submit">Textauftrag senden</button>
          </form>
          <form class="ph-card" id="form-code-print">
            <h3 style="margin-top:0;">QR-Code &amp; Barcode drucken</h3>
            <label class="ph-label" for="cp-type">Codetyp</label>
            <select class="ph-select" id="cp-type">
              <option value="qr">QR-Code</option>
              <option value="ean13">EAN-13</option>
              <option value="ean8">EAN-8</option>
              <option value="code128">Code128</option>
            </select>
            <label class="ph-label" for="cp-val">Code-Wert</label>
            <input class="ph-input" id="cp-val" value="INV-2026-0042" required>
            <label class="ph-label" for="cp-label">Beschriftung</label>
            <input class="ph-input" id="cp-label" value="Lagerplatz A-14">
            <button class="ph-btn" type="submit">Code drucken</button>
          </form>
        </div>`;
    }

    if (activeView === 'documents') {
      const docs = await api('/api/v1/documents');
      return `
        <div class="ph-header">
          <div>
            <h1 class="ph-title">Dokumente</h1>
            <p class="ph-subtitle">Unterstützt PDF, TXT, PNG, JPG, CSV, DOCX und XLSX. Der Raspberry Pi rastert oder konvertiert lokal.</p>
          </div>
        </div>
        <form class="ph-card" id="form-doc-upload">
          <h3 style="margin-top:0;">Dokument hochladen</h3>
          <input class="ph-input" id="doc-file" type="file" accept=".pdf,.txt,.png,.jpg,.jpeg,.csv,.docx,.xlsx" required>
          <button class="ph-btn" type="submit">Sicher hochladen</button>
        </form>
        <div class="ph-card">
          <h3 style="margin-top:0;">Gespeicherte Dokumente (${docs.documents.length})</h3>
          <div class="ph-table-wrap">
            <table class="ph-table">
              <thead><tr><th>Dateiname</th><th>Typ</th><th>Größe</th><th>Backend</th><th>Aktionen</th></tr></thead>
              <tbody>
                ${docs.documents.length ? docs.documents.map((d) => `
                  <tr>
                    <td>${esc(d.original_filename)}</td>
                    <td>${esc(d.extension)}</td>
                    <td>${Math.max(1, Math.round(d.size_bytes / 1024))} KB</td>
                    <td>${esc(d.storage_backend)}</td>
                    <td style="display:flex;gap:8px;">
                      <button class="ph-btn ph-btn-sm" data-print-doc="${d.id}" data-doc-name="${esc(d.original_filename)}">Drucken</button>
                      <button class="ph-btn-secondary ph-btn-sm" data-del-doc="${d.id}">Löschen</button>
                    </td>
                  </tr>`).join('') : '<tr><td colspan="5" style="color:var(--muted);">Noch keine Dokumente hochgeladen.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>`;
    }

    if (activeView === 'designer') {
      return `
        <div class="ph-header">
          <div>
            <h1 class="ph-title">Beleg-Designer</h1>
            <p class="ph-subtitle">Visueller Editor mit Echtzeit-Thermovorschau für 80 mm und 58 mm Bonrollen.</p>
          </div>
        </div>
        <div class="ph-grid ph-grid-2">
          <div class="ph-card">
            <label class="ph-label">Firmenname</label>
            <input class="ph-input" id="ds-company" value="${esc(designerState.companyName)}">
            <label class="ph-label">Überschrift</label>
            <input class="ph-input" id="ds-header" value="${esc(designerState.header)}">
            <label class="ph-label">Papierbreite</label>
            <select class="ph-select" id="ds-width">
              <option value="80" ${Number(designerState.paperWidthMm) === 80 ? 'selected' : ''}>80 mm (Standard TM-T20II)</option>
              <option value="58" ${Number(designerState.paperWidthMm) === 58 ? 'selected' : ''}>58 mm</option>
            </select>
            <label class="ph-label">Artikel (JSON-Liste: [{"name":"...","qty":1,"price":2.5}])</label>
            <textarea class="ph-textarea" id="ds-items">${esc(JSON.stringify(designerState.items, null, 2))}</textarea>
            <label class="ph-label">QR-Code Inhalt</label>
            <input class="ph-input" id="ds-qr" value="${esc(designerState.qrValue)}">
            <label class="ph-label">Barcode-Wert</label>
            <input class="ph-input" id="ds-barcode" value="${esc(designerState.barcodeValue)}">
            <label class="ph-label">Fußzeile</label>
            <input class="ph-input" id="ds-footer" value="${esc(designerState.footer)}">
            <div style="display:flex;gap:10px;flex-wrap:wrap;">
              <button class="ph-btn" id="ds-print">Beleg drucken</button>
              <button class="ph-btn-secondary" id="ds-save-tpl">Als Vorlage speichern</button>
            </div>
          </div>
          <div class="ph-card">
            <h3 style="margin-top:0;">Live-Thermovorschau</h3>
            <div id="ds-preview">${renderThermalReceiptHtml(designerState)}</div>
          </div>
        </div>`;
    }

    if (activeView === 'queue' || activeView === 'history') {
      const res = await api('/api/v1/print/jobs?limit=150');
      const isQueue = activeView === 'queue';
      const jobs = res.jobs.filter((j) =>
        isQueue
          ? ['Wartend', 'Wird verarbeitet', 'Wird gedruckt', 'Unklar'].includes(j.status)
          : ['Erfolgreich', 'Fehlgeschlagen', 'Abgebrochen', 'Unklar'].includes(j.status)
      );
      return `
        <div class="ph-header">
          <div>
            <h1 class="ph-title">${isQueue ? 'Druckwarteschlange' : 'Druckverlauf'}</h1>
            <p class="ph-subtitle">${isQueue ? 'Aktive, wartende und unklare Druckaufträge verwalten.' : 'Vollständige Historie inkl. Wiederholungsdruck.'}</p>
          </div>
        </div>
        <div class="ph-card">
          <div class="ph-table-wrap">
            <table class="ph-table">
              <thead><tr><th>Auftrag</th><th>Typ</th><th>Quelle</th><th>Kopien</th><th>Status</th><th>Zeitpunkt</th><th>Aktionen</th></tr></thead>
              <tbody>
                ${jobs.length ? jobs.map((j) => `
                  <tr>
                    <td><strong>${esc(j.title)}</strong><div style="font-size:12px;color:var(--muted);">${esc(j.job_uid)}${j.external_reference_id ? ` · Ref: ${esc(j.external_reference_id)}` : ''}</div></td>
                    <td>${esc(j.job_type)}</td>
                    <td>${esc(j.source)}</td>
                    <td>${esc(j.copies)}</td>
                    <td>
                      <span class="ph-status ${statusClass(j.status)}">${esc(j.status)}</span>
                      ${j.error_message ? `<div style="font-size:12px;color:#991b1b;">${esc(j.error_message)}</div>` : ''}
                      ${j.unclear_reason ? `<div style="font-size:12px;color:#b45309;">${esc(j.unclear_reason)}</div>` : ''}
                    </td>
                    <td>${esc(fmtDate(j.created_at))}</td>
                    <td style="display:flex;gap:6px;flex-wrap:wrap;">
                      ${['Wartend', 'Wird verarbeitet'].includes(j.status) ? `<button class="ph-btn-secondary ph-btn-sm" data-cancel-job="${esc(j.job_uid)}">Abbrechen</button>` : ''}
                      ${j.status === 'Unklar' ? `<button class="ph-btn ph-btn-sm" data-resolve-ok="${esc(j.job_uid)}">Als gedruckt</button><button class="ph-btn-secondary ph-btn-sm" data-resolve-fail="${esc(j.job_uid)}">Als fehlgeschlagen</button>` : ''}
                      ${j.status !== 'Unklar' ? `<button class="ph-btn-secondary ph-btn-sm" data-retry-job="${esc(j.job_uid)}">Erneut drucken</button>` : ''}
                    </td>
                  </tr>`).join('') : '<tr><td colspan="7" style="color:var(--muted);">Keine Einträge vorhanden.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>`;
    }

    if (activeView === 'templates') {
      const res = await api('/api/v1/templates');
      return `
        <div class="ph-header">
          <div>
            <h1 class="ph-title">Vorlagen</h1>
            <p class="ph-subtitle">Wiederverwendbare Beleg-Layouts für Inventar, Kasse, Lieferscheine und Rückgaben.</p>
          </div>
        </div>
        <div class="ph-grid ph-grid-2">
          ${res.templates.map((t) => `
            <div class="ph-card" style="margin:0;">
              <div style="display:flex;justify-content:space-between;align-items:start;gap:8px;">
                <div>
                  <h3 style="margin:0;">${esc(t.name)}</h3>
                  <div class="ph-subtitle">${esc(t.category)} — ${esc(t.description)}</div>
                </div>
              </div>
              <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:14px;">
                <button class="ph-btn ph-btn-sm" data-tpl-load="${t.id}">Im Designer öffnen</button>
                <button class="ph-btn-secondary ph-btn-sm" data-tpl-dup="${t.id}">Duplizieren</button>
                <button class="ph-btn-secondary ph-btn-sm" data-tpl-del="${t.id}">Löschen</button>
              </div>
            </div>`).join('')}
        </div>`;
    }

    if (activeView === 'api') {
      const res = await api('/api/v1/keys');
      const origin = window.location.origin;
      return `
        <div class="ph-header">
          <div>
            <h1 class="ph-title">API &amp; Integrationen</h1>
            <p class="ph-subtitle">Verbinden Sie Ihr bestehendes Inventarsystem per Bearer-API-Key und Idempotency-Key.</p>
          </div>
        </div>
        ${revealedSecret ? `<div class="ph-alert ph-alert-ok"><strong>Neuer API-Key (wird nur einmal angezeigt):</strong><div class="ph-codebox" style="margin-top:8px;">${esc(revealedSecret)}</div></div>` : ''}
        <form class="ph-card" id="form-new-key">
          <h3 style="margin-top:0;">Neuen API-Key erstellen</h3>
          <label class="ph-label" for="ak-name">Bezeichnung</label>
          <input class="ph-input" id="ak-name" placeholder="z. B. Inventarsystem Render" required>
          <button class="ph-btn" type="submit">API-Key generieren</button>
        </form>
        <div class="ph-card">
          <h3 style="margin-top:0;">Vorhandene API-Keys</h3>
          <div class="ph-table-wrap">
            <table class="ph-table">
              <thead><tr><th>Name</th><th>Präfix</th><th>Status</th><th>Zuletzt genutzt</th><th>Aktionen</th></tr></thead>
              <tbody>
                ${res.keys.length ? res.keys.map((k) => `
                  <tr>
                    <td>${esc(k.name)}</td>
                    <td><code>${esc(k.key_prefix)}...</code></td>
                    <td class="ph-status ${k.is_active ? 'ph-status-ok' : 'ph-status-err'}">${k.is_active ? 'Aktiv' : 'Widerrufen'}</td>
                    <td>${esc(fmtDate(k.last_used_at))}</td>
                    <td style="display:flex;gap:6px;">
                      <button class="ph-btn-secondary ph-btn-sm" data-toggle-key="${k.id}">${k.is_active ? 'Deaktivieren' : 'Aktivieren'}</button>
                      <button class="ph-btn-secondary ph-btn-sm" data-del-key="${k.id}">Löschen</button>
                    </td>
                  </tr>`).join('') : '<tr><td colspan="5" style="color:var(--muted);">Noch kein API-Key erstellt.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>
        <div class="ph-card">
          <h3 style="margin-top:0;">Beispiel-Request für Ihr Inventarsystem</h3>
          <div class="ph-codebox">curl -X POST "${esc(origin)}/api/v1/print/jobs" \\
  -H "Authorization: Bearer ph_live_IHR_API_KEY" \\
  -H "Idempotency-Key: inv-order-1042" \\
  -H "Content-Type: application/json" \\
  -d '{"job_type":"receipt","title":"Inventarbeleg #1042","external_reference_id":"INV-1042","payload":{"header":"INVENTARBELEG","items":[{"name":"Artikel A","qty":2,"price":14.5}]}}'</div>
        </div>`;
    }

    if (activeView === 'devices') {
      const res = await api('/api/v1/devices');
      return `
        <div class="ph-header">
          <div>
            <h1 class="ph-title">Geräte &amp; Drucker</h1>
            <p class="ph-subtitle">Raspberry Pi 4B Agents koppeln, Token rotieren und Epson TM-T20II Parameter anpassen.</p>
          </div>
        </div>
        ${revealedSecret ? `<div class="ph-alert ph-alert-ok"><strong>Neuer Einmal-Code / Token:</strong><div class="ph-codebox" style="margin-top:8px;">${esc(revealedSecret)}</div></div>` : ''}
        <form class="ph-card" id="form-new-device">
          <h3 style="margin-top:0;">Neuen Raspberry Pi koppeln</h3>
          <div class="ph-grid ph-grid-2">
            <div>
              <label class="ph-label" for="dv-name">Gerätename</label>
              <input class="ph-input" id="dv-name" value="Raspberry Pi Lager" required>
            </div>
            <div>
              <label class="ph-label" for="dv-printer">Druckername</label>
              <input class="ph-input" id="dv-printer" value="Epson TM-T20II" required>
            </div>
          </div>
          <button class="ph-btn" type="submit">Kopplungscode erzeugen</button>
        </form>
        <div class="ph-card">
          <h3 style="margin-top:0;">Gekoppelte Geräte</h3>
          <div class="ph-table-wrap">
            <table class="ph-table">
              <thead><tr><th>Name</th><th>UID</th><th>Status</th><th>Lokale IP</th><th>Letzter Kontakt</th><th>Aktionen</th></tr></thead>
              <tbody>
                ${res.devices.length ? res.devices.map((d) => `
                  <tr>
                    <td>${esc(d.name)}</td>
                    <td><code>${esc(d.device_uid)}</code></td>
                    <td class="ph-status ${statusClass(d.status)}">${esc(d.status)} ${d.is_paired ? '(Gekoppelt)' : '(Wartet)'}</td>
                    <td>${esc(d.local_ip || '—')}</td>
                    <td>${esc(fmtDate(d.last_seen_at))}</td>
                    <td style="display:flex;gap:6px;">
                      <button class="ph-btn-secondary ph-btn-sm" data-rotate-dev="${d.id}">Token rotieren</button>
                      <button class="ph-btn-secondary ph-btn-sm" data-del-dev="${d.id}">Entfernen</button>
                    </td>
                  </tr>`).join('') : '<tr><td colspan="6" style="color:var(--muted);">Noch kein Gerät registriert.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>`;
    }

    if (activeView === 'settings') {
      const res = await api('/api/v1/settings');
      const s = res.settings || {};
      const printer = res.printers[0];
      return `
        <div class="ph-header">
          <div>
            <h1 class="ph-title">Einstellungen</h1>
            <p class="ph-subtitle">Globale Standardwerte und Drucker-Hardwareparameter (80 mm / 58 mm, Dichte, Schnitt).</p>
          </div>
        </div>
        <form class="ph-card" id="form-settings">
          <h3 style="margin-top:0;">System- &amp; Speichereinstellungen</h3>
          <p class="ph-subtitle" style="margin-bottom:12px;">Aktives Speicher-Backend: <strong>${esc(res.storage_backend)}</strong> · Cloudflare-Proxy: <strong>${res.cloudflare_proxied ? 'Aktiv' : 'Aus'}</strong></p>
          <label class="ph-label" for="st-company">Standard-Firmenname</label>
          <input class="ph-input" id="st-company" value="${esc(s.company_name || 'PrintHub GmbH')}">
          <label class="ph-label" for="st-poll">Agent-Abfrageintervall (Sekunden)</label>
          <input class="ph-input" id="st-poll" type="number" min="2" max="60" value="${esc(s.agent_poll_interval_sec || '3')}">
          <button class="ph-btn" type="submit">Systemeinstellungen speichern</button>
        </form>
        ${printer ? `
          <form class="ph-card" id="form-printer-cfg" data-printer-id="${printer.id}">
            <h3 style="margin-top:0;">Drucker: ${esc(printer.name)}</h3>
            <div class="ph-grid ph-grid-2">
              <div>
                <label class="ph-label">Papierbreite</label>
                <select class="ph-select" id="pr-width">
                  <option value="80" ${printer.paper_width_mm === 80 ? 'selected' : ''}>80 mm</option>
                  <option value="58" ${printer.paper_width_mm === 58 ? 'selected' : ''}>58 mm</option>
                </select>
              </div>
              <div>
                <label class="ph-label">Schnittstelle</label>
                <select class="ph-select" id="pr-iface">
                  <option value="USB" ${printer.interface_type === 'USB' ? 'selected' : ''}>USB (ESC/POS)</option>
                  <option value="CUPS" ${printer.interface_type === 'CUPS' ? 'selected' : ''}>CUPS</option>
                </select>
              </div>
              <div>
                <label class="ph-label">Druckdichte (0-4)</label>
                <input class="ph-input" id="pr-density" type="number" min="0" max="4" value="${esc(printer.print_density)}">
              </div>
              <div>
                <label class="ph-label">Vorschubzeilen (0-10)</label>
                <input class="ph-input" id="pr-feed" type="number" min="0" max="10" value="${esc(printer.auto_feed_lines)}">
              </div>
            </div>
            <label style="display:block;margin-bottom:12px;"><input type="checkbox" id="pr-cut" ${printer.auto_cut ? 'checked' : ''}> Papier automatisch abschneiden</label>
            <button class="ph-btn" type="submit">Druckerprofil speichern</button>
          </form>` : ''}`;
    }

    // Security View
    const [sessionsRes, auditRes] = await Promise.all([api('/api/auth/sessions'), api('/api/v1/audit?limit=40')]);
    return `
      <div class="ph-header">
        <div>
          <h1 class="ph-title">Sicherheit</h1>
          <p class="ph-subtitle">Passwort ändern, 2FA (TOTP) verwalten, aktive Sitzungen prüfen und Audit-Logs einsehen.</p>
        </div>
      </div>
      <div class="ph-grid ph-grid-2">
        <form class="ph-card" id="form-pw">
          <h3 style="margin-top:0;">Passwort ändern</h3>
          <label class="ph-label">Aktuelles Passwort</label>
          <input class="ph-input" id="pw-cur" type="password" required>
          <label class="ph-label">Neues Passwort (mind. 10 Zeichen)</label>
          <input class="ph-input" id="pw-new" type="password" minlength="10" required>
          <button class="ph-btn" type="submit">Passwort aktualisieren</button>
        </form>
        <div class="ph-card">
          <h3 style="margin-top:0;">Zwei-Faktor-Authentifizierung (TOTP)</h3>
          <p class="ph-subtitle" style="margin-bottom:12px;">Aktueller Status: <strong>${currentUser?.totp_enabled ? 'Aktiviert' : 'Deaktiviert'}</strong></p>
          ${!currentUser?.totp_enabled ? `
            <button class="ph-btn" id="btn-2fa-init">2FA einrichten</button>
            ${totpSetupData ? `
              <div style="margin-top:12px;">
                <div class="ph-subtitle">Geheimschlüssel für Authenticator-App:</div>
                <div class="ph-codebox" style="margin:6px 0 10px;">${esc(totpSetupData.secret)}</div>
                <form id="form-2fa-enable" style="display:flex;gap:8px;">
                  <input class="ph-input" id="totp-enable-code" placeholder="6-stelliger Code" style="margin:0;">
                  <button class="ph-btn" type="submit">Aktivieren</button>
                </form>
              </div>` : ''}` : `
            <form id="form-2fa-disable" style="display:flex;gap:8px;">
              <input class="ph-input" id="totp-disable-code" placeholder="6-stelliger Code zur Bestätigung" style="margin:0;">
              <button class="ph-btn-secondary" type="submit">2FA deaktivieren</button>
            </form>`}
        </div>
      </div>
      <div class="ph-card">
        <h3 style="margin-top:0;">Aktive Sitzungen (${sessionsRes.sessions.length})</h3>
        <div class="ph-table-wrap">
          <table class="ph-table">
            <thead><tr><th>IP-Adresse</th><th>Client</th><th>Erstellt</th><th>Aktion</th></tr></thead>
            <tbody>
              ${sessionsRes.sessions.map((s) => `
                <tr>
                  <td>${esc(s.ip_address)}</td>
                  <td>${esc((s.user_agent || '').slice(0, 60))}</td>
                  <td>${esc(fmtDate(s.created_at))}</td>
                  <td>${s.id === sessionsRes.current_session_id ? '<em>Aktuelle Sitzung</em>' : `<button class="ph-btn-secondary ph-btn-sm" data-revoke-sess="${esc(s.id)}">Widerrufen</button>`}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>
      <div class="ph-card">
        <h3 style="margin-top:0;">Sicherheits- &amp; Audit-Protokoll</h3>
        <div class="ph-table-wrap">
          <table class="ph-table">
            <thead><tr><th>Zeitpunkt</th><th>Aktion</th><th>Akteur</th><th>Ziel</th><th>IP</th></tr></thead>
            <tbody>
              ${auditRes.logs.map((l) => `
                <tr>
                  <td>${esc(fmtDate(l.created_at))}</td>
                  <td>${esc(l.action)}</td>
                  <td>${esc(l.actor_type)} #${esc(l.actor_id)}</td>
                  <td>${esc(l.target_type)} ${esc(l.target_id)}</td>
                  <td>${esc(l.ip_address || '—')}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>`;
  }

  function bindEvents() {
    root.querySelectorAll('[data-nav]').forEach((btn) =>
      btn.addEventListener('click', () => {
        activeView = btn.dataset.nav;
        revealedSecret = null;
        flashMsg = null;
        renderApp();
      })
    );
    document.getElementById('btn-logout')?.addEventListener('click', async () => {
      await api('/api/auth/logout', { method: 'POST' });
      csrfToken = '';
      currentUser = null;
      boot();
    });
    document.getElementById('btn-test-print')?.addEventListener('click', async () => {
      await api('/api/v1/print/jobs', { method: 'POST', json: { job_type: 'test', title: 'Cloud Testseite', payload: {} } });
      setFlash('ok', 'Testseite in die Druckwarteschlange eingereiht.');
      renderApp();
    });

    document.getElementById('form-text-print')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      await api('/api/v1/print/jobs', {
        method: 'POST',
        json: {
          job_type: 'text',
          title: document.getElementById('tp-title').value,
          copies: Number(document.getElementById('tp-copies').value || 1),
          payload: {
            heading: document.getElementById('tp-heading').value,
            text: document.getElementById('tp-text').value,
            bold: document.getElementById('tp-bold').checked,
            align: document.getElementById('tp-center').checked ? 'center' : 'left',
            divider: document.getElementById('tp-hr').checked,
            autoCut: document.getElementById('tp-cut').checked,
          },
        },
      });
      setFlash('ok', 'Textdruckauftrag wurde erstellt.');
      renderApp();
    });

    document.getElementById('form-code-print')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const codeType = document.getElementById('cp-type').value;
      const value = document.getElementById('cp-val').value;
      const label = document.getElementById('cp-label').value;
      await api('/api/v1/print/jobs', {
        method: 'POST',
        json: {
          job_type: 'code',
          title: `Code: ${value}`,
          payload: { codeType, value, label, autoCut: true },
        },
      });
      setFlash('ok', 'Code-Druckauftrag wurde erstellt.');
      renderApp();
    });

    document.getElementById('form-doc-upload')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fileInput = document.getElementById('doc-file');
      if (!fileInput.files.length) return;
      const formData = new FormData();
      formData.append('file', fileInput.files[0]);
      await api('/api/v1/documents', { method: 'POST', body: formData });
      setFlash('ok', 'Dokument sicher hochgeladen.');
      renderApp();
    });

    root.querySelectorAll('[data-print-doc]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        await api('/api/v1/print/jobs', {
          method: 'POST',
          json: {
            job_type: 'document',
            document_id: Number(btn.dataset.printDoc),
            title: `Dokument: ${btn.dataset.docName}`,
            payload: { autoCut: true },
          },
        });
        setFlash('ok', 'Dokumentdruckauftrag an die Warteschlange gesendet.');
        renderApp();
      })
    );

    root.querySelectorAll('[data-del-doc]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        await api(`/api/v1/documents/${btn.dataset.delDoc}`, { method: 'DELETE' });
        setFlash('ok', 'Dokument gelöscht.');
        renderApp();
      })
    );

    const dsInputs = ['ds-company', 'ds-header', 'ds-width', 'ds-items', 'ds-qr', 'ds-barcode', 'ds-footer'];
    dsInputs.forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('input', () => {
        designerState.companyName = document.getElementById('ds-company').value;
        designerState.header = document.getElementById('ds-header').value;
        designerState.paperWidthMm = Number(document.getElementById('ds-width').value);
        designerState.qrValue = document.getElementById('ds-qr').value;
        designerState.barcodeValue = document.getElementById('ds-barcode').value;
        designerState.footer = document.getElementById('ds-footer').value;
        try {
          const parsed = JSON.parse(document.getElementById('ds-items').value);
          if (Array.isArray(parsed)) designerState.items = parsed;
        } catch {}
        const preview = document.getElementById('ds-preview');
        if (preview) preview.innerHTML = renderThermalReceiptHtml(designerState);
      });
    });

    document.getElementById('ds-print')?.addEventListener('click', async () => {
      await api('/api/v1/print/jobs', {
        method: 'POST',
        json: { job_type: 'receipt', title: `${designerState.header} — ${designerState.companyName}`, payload: designerState },
      });
      setFlash('ok', 'Beleg aus dem Designer an die Warteschlange gesendet.');
      renderApp();
    });

    document.getElementById('ds-save-tpl')?.addEventListener('click', async () => {
      await api('/api/v1/templates', {
        method: 'POST',
        json: { name: `${designerState.header} (${designerState.companyName})`, category: 'Individuell', description: 'Aus Beleg-Designer gespeichert', layout: designerState },
      });
      setFlash('ok', 'Vorlage gespeichert.');
      renderApp();
    });

    root.querySelectorAll('[data-cancel-job]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        await api(`/api/v1/print/jobs/${btn.dataset.cancelJob}/cancel`, { method: 'POST' });
        setFlash('ok', 'Druckauftrag abgebrochen.');
        renderApp();
      })
    );
    root.querySelectorAll('[data-retry-job]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        await api(`/api/v1/print/jobs/${btn.dataset.retryJob}/retry`, { method: 'POST' });
        setFlash('ok', 'Wiederholungsdruck erstellt.');
        renderApp();
      })
    );
    root.querySelectorAll('[data-resolve-ok]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        await api(`/api/v1/print/jobs/${btn.dataset.resolveOk}/resolve`, { method: 'POST', json: { status: 'Erfolgreich' } });
        setFlash('ok', 'Auftrag als erfolgreich geklärt.');
        renderApp();
      })
    );
    root.querySelectorAll('[data-resolve-fail]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        await api(`/api/v1/print/jobs/${btn.dataset.resolveFail}/resolve`, { method: 'POST', json: { status: 'Fehlgeschlagen' } });
        setFlash('ok', 'Auftrag als fehlgeschlagen markiert.');
        renderApp();
      })
    );

    root.querySelectorAll('[data-tpl-load]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        const res = await api('/api/v1/templates');
        const found = res.templates.find((t) => String(t.id) === btn.dataset.tplLoad);
        if (found?.layout_json) {
          designerState = Object.assign({}, designerState, found.layout_json);
          activeView = 'designer';
          renderApp();
        }
      })
    );
    root.querySelectorAll('[data-tpl-dup]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        await api(`/api/v1/templates/${btn.dataset.tplDup}/duplicate`, { method: 'POST' });
        setFlash('ok', 'Vorlage dupliziert.');
        renderApp();
      })
    );
    root.querySelectorAll('[data-tpl-del]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        await api(`/api/v1/templates/${btn.dataset.tplDel}`, { method: 'DELETE' });
        setFlash('ok', 'Vorlage gelöscht.');
        renderApp();
      })
    );

    document.getElementById('form-new-key')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const res = await api('/api/v1/keys', { method: 'POST', json: { name: document.getElementById('ak-name').value } });
      revealedSecret = res.secret;
      setFlash('ok', 'API-Key erstellt.');
      renderApp();
    });
    root.querySelectorAll('[data-toggle-key]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        await api(`/api/v1/keys/${btn.dataset.toggleKey}/toggle`, { method: 'POST' });
        renderApp();
      })
    );
    root.querySelectorAll('[data-del-key]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        await api(`/api/v1/keys/${btn.dataset.delKey}`, { method: 'DELETE' });
        renderApp();
      })
    );

    document.getElementById('form-new-device')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const res = await api('/api/v1/devices/pairing', {
        method: 'POST',
        json: { name: document.getElementById('dv-name').value, printer_name: document.getElementById('dv-printer').value },
      });
      revealedSecret = `Kopplungscode (30 Min. gültig): ${res.pairing_code}`;
      setFlash('ok', 'Geräte-Kopplungscode erzeugt.');
      renderApp();
    });
    root.querySelectorAll('[data-rotate-dev]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        const res = await api(`/api/v1/devices/${btn.dataset.rotateDev}/rotate-token`, { method: 'POST' });
        revealedSecret = `Neuer Geräte-Token: ${res.device_token}`;
        renderApp();
      })
    );
    root.querySelectorAll('[data-del-dev]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        await api(`/api/v1/devices/${btn.dataset.delDev}`, { method: 'DELETE' });
        renderApp();
      })
    );

    document.getElementById('form-settings')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      await api('/api/v1/settings', {
        method: 'POST',
        json: {
          company_name: document.getElementById('st-company').value,
          agent_poll_interval_sec: document.getElementById('st-poll').value,
        },
      });
      setFlash('ok', 'Systemeinstellungen gespeichert.');
      renderApp();
    });
    document.getElementById('form-printer-cfg')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = e.currentTarget.dataset.printerId;
      await api(`/api/v1/printers/${id}`, {
        method: 'PATCH',
        json: {
          paper_width_mm: Number(document.getElementById('pr-width').value),
          interface_type: document.getElementById('pr-iface').value,
          print_density: Number(document.getElementById('pr-density').value),
          auto_feed_lines: Number(document.getElementById('pr-feed').value),
          auto_cut: document.getElementById('pr-cut').checked,
        },
      });
      setFlash('ok', 'Druckerprofil gespeichert.');
      renderApp();
    });

    document.getElementById('form-pw')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/api/auth/password', {
          method: 'POST',
          json: {
            current_password: document.getElementById('pw-cur').value,
            new_password: document.getElementById('pw-new').value,
          },
        });
        setFlash('ok', 'Passwort erfolgreich geändert.');
      } catch (err) {
        setFlash('err', err.message);
      }
      renderApp();
    });

    document.getElementById('btn-2fa-init')?.addEventListener('click', async () => {
      totpSetupData = await api('/api/auth/2fa/setup', { method: 'POST' });
      renderApp();
    });
    document.getElementById('form-2fa-enable')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/api/auth/2fa/enable', { method: 'POST', json: { code: document.getElementById('totp-enable-code').value } });
        currentUser.totp_enabled = true;
        totpSetupData = null;
        setFlash('ok', 'Zwei-Faktor-Authentifizierung aktiviert.');
      } catch (err) {
        setFlash('err', err.message);
      }
      renderApp();
    });
    document.getElementById('form-2fa-disable')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/api/auth/2fa/disable', { method: 'POST', json: { code: document.getElementById('totp-disable-code').value } });
        currentUser.totp_enabled = false;
        setFlash('ok', 'Zwei-Faktor-Authentifizierung deaktiviert.');
      } catch (err) {
        setFlash('err', err.message);
      }
      renderApp();
    });
    root.querySelectorAll('[data-revoke-sess]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        await api(`/api/auth/sessions/${btn.dataset.revokeSess}/revoke`, { method: 'POST' });
        setFlash('ok', 'Sitzung widerrufen.');
        renderApp();
      })
    );
  }

  async function renderApp() {
    try {
      const content = await renderSection();
      root.innerHTML = `
        <aside class="ph-sidebar">
          <div class="ph-brand"><span class="ph-brand-dot">P</span> PrintHub</div>
          ${NAV_ITEMS.map(([id, label]) => `<button class="ph-nav-btn ${activeView === id ? 'active' : ''}" data-nav="${id}">${label}</button>`).join('')}
          <button class="ph-nav-btn" id="btn-logout" style="margin-top:auto;">Abmelden</button>
        </aside>
        <main class="ph-main">
          ${flashMsg ? `<div class="ph-alert ${flashMsg.type === 'err' ? 'ph-alert-err' : 'ph-alert-ok'}">${esc(flashMsg.text)}</div>` : ''}
          ${content}
        </main>`;
      bindEvents();
    } catch (err) {
      if (!currentUser) {
        boot();
        return;
      }
      setFlash('err', err.message);
      root.innerHTML = `<main class="ph-main"><div class="ph-alert ph-alert-err">${esc(err.message)}</div></main>`;
    }
  }

  async function boot() {
    const status = await api('/api/auth/status');
    if (status.authenticated) {
      csrfToken = status.csrf_token;
      currentUser = status.user;
      await renderApp();
    } else {
      renderAuth(status.configured);
    }
  }

  boot();
})();
