// Visueller Beleg-Designer für PrintHub Raspberry Pi Edition

document.addEventListener('DOMContentLoaded', () => {
  const form = document.getElementById('receipt-designer-form');
  if (!form) return;

  const itemsContainer = document.getElementById('designer-items');
  const previewEl = document.getElementById('receipt-preview-box');
  let logoDataUrl = '';

  const items = [
    { name: 'Espresso Doppio', qty: 2, price: 3.40 },
    { name: 'Buttercroissant', qty: 1, price: 2.20 },
  ];

  function padLine(left, right, width) {
    const l = left.trim();
    const r = right.trim();
    const maxLeft = Math.max(4, width - r.length - 1);
    const trimmed = l.length > maxLeft ? l.slice(0, maxLeft - 1) + '…' : l;
    const gap = Math.max(1, width - trimmed.length - r.length);
    return trimmed + ' '.repeat(gap) + r;
  }

  function centerText(text, width) {
    return text.split('\n').map((line) => {
      const t = line.trim();
      if (t.length >= width) return t;
      const pad = Math.floor((width - t.length) / 2);
      return ' '.repeat(pad) + t;
    }).join('\n');
  }

  function renderItemsEditor() {
    itemsContainer.innerHTML = '';
    items.forEach((item, idx) => {
      const row = document.createElement('div');
      row.style.display = 'grid';
      row.style.gridTemplateColumns = '1fr 70px 90px 36px';
      row.style.gap = '8px';
      row.style.marginBottom = '8px';

      const nameIn = document.createElement('input');
      nameIn.className = 'input';
      nameIn.value = item.name;
      nameIn.placeholder = 'Artikel';
      nameIn.addEventListener('input', () => { item.name = nameIn.value; renderPreview(); });

      const qtyIn = document.createElement('input');
      qtyIn.className = 'input tabular';
      qtyIn.type = 'number';
      qtyIn.min = '1';
      qtyIn.value = item.qty;
      qtyIn.addEventListener('input', () => { item.qty = Math.max(1, Number(qtyIn.value || 1)); renderPreview(); });

      const priceIn = document.createElement('input');
      priceIn.className = 'input tabular';
      priceIn.type = 'number';
      priceIn.step = '0.01';
      priceIn.min = '0';
      priceIn.value = item.price.toFixed(2);
      priceIn.addEventListener('input', () => { item.price = Math.max(0, Number(priceIn.value || 0)); renderPreview(); });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-secondary';
      delBtn.textContent = '×';
      delBtn.addEventListener('click', () => {
        if (items.length > 1) { items.splice(idx, 1); renderItemsEditor(); renderPreview(); }
      });

      row.append(nameIn, qtyIn, priceIn, delBtn);
      itemsContainer.appendChild(row);
    });
  }

  function renderPreview() {
    const width = previewEl.dataset.paperWidth === '58' ? 32 : 48;
    const company = document.getElementById('rd-company').value.trim();
    const address = document.getElementById('rd-address').value.trim();
    const heading = document.getElementById('rd-heading').value.trim();
    const align = document.getElementById('rd-align').value;
    const showDate = document.getElementById('rd-datetime').checked;
    const taxRate = Number(document.getElementById('rd-tax').value || 19);
    const discount = Math.max(0, Number(document.getElementById('rd-discount').value || 0));
    const qrText = document.getElementById('rd-qr').value.trim();
    const footer = document.getElementById('rd-footer').value.trim();

    const lines = [];
    const formatHeader = (txt) => align === 'center' ? centerText(txt, width) : txt;
    if (logoDataUrl) lines.push(centerText('[ LOGO ]', width));
    if (company) lines.push(formatHeader(company.toUpperCase()));
    if (address) lines.push(formatHeader(address));
    if (heading) lines.push(formatHeader(heading));
    lines.push('-'.repeat(width));

    if (showDate) {
      const now = new Date();
      const dt = now.toLocaleDateString('de-DE') + ' ' + now.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
      lines.push(padLine('Datum/Zeit:', dt, width));
      lines.push('-'.repeat(width));
    }

    let subtotal = 0;
    items.forEach((it) => {
      const lineTotal = it.qty * it.price;
      subtotal += lineTotal;
      const label = it.qty > 1 ? `${it.qty}x ${it.name}` : it.name;
      lines.push(padLine(label, `${lineTotal.toFixed(2)} EUR`, width));
    });

    const total = Math.max(0, subtotal - discount);
    const net = taxRate > 0 ? total / (1 + taxRate / 100) : total;
    const tax = total - net;

    lines.push('-'.repeat(width));
    lines.push(padLine('Zwischensumme:', `${subtotal.toFixed(2)} EUR`, width));
    if (discount > 0) lines.push(padLine('Rabatt:', `-${discount.toFixed(2)} EUR`, width));
    if (taxRate > 0) lines.push(padLine(`inkl. MwSt (${taxRate}%):`, `${tax.toFixed(2)} EUR`, width));
    lines.push('='.repeat(width));
    lines.push(padLine('GESAMT', `${total.toFixed(2)} EUR`, width));
    lines.push('='.repeat(width));

    if (qrText) {
      lines.push('');
      lines.push(centerText(`[ QR: ${qrText.slice(0, 22)} ]`, width));
    }
    if (footer) {
      lines.push('');
      lines.push(centerText(footer, width));
    }

    previewEl.textContent = lines.join('\n');
  }

  document.getElementById('btn-add-item').addEventListener('click', () => {
    items.push({ name: 'Neuer Artikel', qty: 1, price: 1.00 });
    renderItemsEditor();
    renderPreview();
  });

  form.querySelectorAll('input, select, textarea').forEach((el) => {
    el.addEventListener('input', renderPreview);
    el.addEventListener('change', renderPreview);
  });

  const logoInput = document.getElementById('rd-logo');
  if (logoInput) {
    logoInput.addEventListener('change', (ev) => {
      const file = ev.target.files?.[0];
      if (!file) { logoDataUrl = ''; renderPreview(); return; }
      const reader = new FileReader();
      reader.onload = () => { logoDataUrl = String(reader.result || ''); renderPreview(); };
      reader.readAsDataURL(file);
    });
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      const res = await apiRequest('/api/print/receipt', 'POST', {
        document_name: document.getElementById('rd-heading').value || 'Kassenbeleg',
        company_name: document.getElementById('rd-company').value,
        company_address: document.getElementById('rd-address').value,
        heading: document.getElementById('rd-heading').value,
        header_align: document.getElementById('rd-align').value,
        show_datetime: document.getElementById('rd-datetime').checked,
        items,
        tax_rate: Number(document.getElementById('rd-tax').value || 19),
        discount: Number(document.getElementById('rd-discount').value || 0),
        qr_text: document.getElementById('rd-qr').value,
        footer: document.getElementById('rd-footer').value,
        logo_data_url: logoDataUrl,
        copies: Number(document.getElementById('rd-copies').value || 1),
        auto_cut: document.getElementById('rd-cut').checked,
      });
      showBanner('designer-banner', `Beleg #${res.id} erfolgreich gedruckt.`, 'success');
    } catch (err) {
      showBanner('designer-banner', `Fehler beim Drucken: ${err.message}`, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  renderItemsEditor();
  renderPreview();
});
