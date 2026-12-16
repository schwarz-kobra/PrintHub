// PrintHub Raspberry Pi Client JS (CSRF-geschützte API-Aufrufe & Navigation)

function getCsrfToken() {
  const meta = document.querySelector('meta[name="csrf-token"]');
  return meta ? meta.getAttribute('content') : '';
}

async function apiRequest(url, method = 'GET', body = null) {
  const headers = {
    'X-CSRFToken': getCsrfToken(),
  };
  const options = { method, headers };
  if (body !== null) {
    headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }
  const response = await fetch(url, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || data.error_message || `HTTP ${response.status}`);
  }
  return data;
}

function showBanner(containerId, message, type = 'success') {
  const el = document.getElementById(containerId);
  if (!el) return;
  el.className = `alert ${type === 'error' ? 'alert-error' : 'alert-success'}`;
  el.textContent = message;
  el.style.display = 'block';
}

document.addEventListener('DOMContentLoaded', () => {
  const menuBtn = document.getElementById('mobile-menu-btn');
  const sidebar = document.getElementById('sidebar');
  if (menuBtn && sidebar) {
    menuBtn.addEventListener('click', () => sidebar.classList.toggle('open'));
  }

  const testBtn = document.getElementById('btn-test-print');
  if (testBtn) {
    testBtn.addEventListener('click', async () => {
      testBtn.disabled = true;
      try {
        const res = await apiRequest('/api/print/test', 'POST', {});
        showBanner('status-banner', `Testdruck abgeschlossen (${res.escpos_bytes} Bytes gesendet).`, 'success');
      } catch (err) {
        showBanner('status-banner', `Testdruck fehlgeschlagen: ${err.message}`, 'error');
      } finally {
        testBtn.disabled = false;
      }
    });
  }

  document.querySelectorAll('[data-reprint-id]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-reprint-id');
      btn.disabled = true;
      try {
        await apiRequest(`/api/history/${id}/reprint`, 'POST', {});
        window.location.reload();
      } catch (err) {
        showBanner('history-banner', `Nachdruck fehlgeschlagen: ${err.message}`, 'error');
        btn.disabled = false;
      }
    });
  });

  const textForm = document.getElementById('free-text-form');
  if (textForm) {
    textForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const submitBtn = textForm.querySelector('button[type="submit"]');
      submitBtn.disabled = true;
      try {
        const payload = {
          document_name: document.getElementById('ft-doc-name').value,
          text: document.getElementById('ft-text').value,
          align: document.getElementById('ft-align').value,
          size: document.getElementById('ft-size').value,
          bold: document.getElementById('ft-bold').checked,
          italic: document.getElementById('ft-italic').checked,
          divider: document.getElementById('ft-divider').checked,
          qr_text: document.getElementById('ft-qr').value,
          copies: Number(document.getElementById('ft-copies').value || 1),
          auto_cut: document.getElementById('ft-cut').checked,
          logo_data_url: textForm.dataset.logo || '',
        };
        const res = await apiRequest('/api/print/text', 'POST', payload);
        showBanner('print-banner', `Druckauftrag #${res.id} erfolgreich gedruckt.`, 'success');
      } catch (err) {
        showBanner('print-banner', `Fehler beim Drucken: ${err.message}`, 'error');
      } finally {
        submitBtn.disabled = false;
      }
    });

    const logoInput = document.getElementById('ft-logo');
    if (logoInput) {
      logoInput.addEventListener('change', (ev) => {
        const file = ev.target.files?.[0];
        if (!file) { textForm.dataset.logo = ''; return; }
        const reader = new FileReader();
        reader.onload = () => { textForm.dataset.logo = String(reader.result || ''); };
        reader.readAsDataURL(file);
      });
    }
  }

  const settingsForm = document.getElementById('settings-form');
  if (settingsForm) {
    settingsForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const payload = {
        printer_model: document.getElementById('set-model').value,
        usb_vendor_id: document.getElementById('set-vid').value,
        usb_product_id: document.getElementById('set-pid').value,
        usb_device_path: document.getElementById('set-path').value,
        paper_width_mm: document.getElementById('set-width').value,
        print_density: document.getElementById('set-density').value,
        auto_feed_lines: document.getElementById('set-feed').value,
        auto_cut: document.getElementById('set-cut').checked ? '1' : '0',
        company_name: document.getElementById('set-company').value,
        company_address: document.getElementById('set-address').value,
        default_footer: document.getElementById('set-footer').value,
      };
      try {
        await apiRequest('/api/settings', 'POST', payload);
        showBanner('settings-banner', 'Einstellungen gespeichert.', 'success');
      } catch (err) {
        showBanner('settings-banner', `Fehler: ${err.message}`, 'error');
      }
    });
  }

  const detectBtn = document.getElementById('btn-detect-usb');
  if (detectBtn) {
    detectBtn.addEventListener('click', async () => {
      detectBtn.disabled = true;
      try {
        const res = await apiRequest('/api/usb/detect', 'GET');
        const listEl = document.getElementById('usb-devices-list');
        if (res.devices.length === 0) {
          listEl.textContent = 'Keine USB-Drucker erkannt.';
        } else {
          listEl.innerHTML = '';
          res.devices.forEach((dev) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'btn btn-secondary';
            btn.style.marginRight = '8px';
            btn.style.marginBottom = '8px';
            btn.textContent = `${dev.product} (${dev.vendor_id}:${dev.product_id})`;
            btn.addEventListener('click', () => {
              if (dev.vendor_id.startsWith('0x')) document.getElementById('set-vid').value = dev.vendor_id;
              if (dev.product_id.startsWith('0x')) document.getElementById('set-pid').value = dev.product_id;
              if (dev.bus.startsWith('/dev/')) document.getElementById('set-path').value = dev.bus;
            });
            listEl.appendChild(btn);
          });
        }
      } catch (err) {
        showBanner('settings-banner', `USB-Suche fehlgeschlagen: ${err.message}`, 'error');
      } finally {
        detectBtn.disabled = false;
      }
    });
  }

  const pwForm = document.getElementById('password-form');
  if (pwForm) {
    pwForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await apiRequest('/api/settings/password', 'POST', {
          current_password: document.getElementById('pw-current').value,
          new_password: document.getElementById('pw-new').value,
        });
        pwForm.reset();
        showBanner('settings-banner', 'Administratorpasswort erfolgreich aktualisiert.', 'success');
      } catch (err) {
        showBanner('settings-banner', `Fehler: ${err.message}`, 'error');
      }
    });
  }
});
