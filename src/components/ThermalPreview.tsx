import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import type { FreeTextPayload, ReceiptPayload } from '../types';
import { BarcodeSvg } from './BarcodeSvg';

interface ThermalPreviewProps {
  mode: 'receipt' | 'text' | 'code' | 'document';
  paperWidthMm: 58 | 80;
  density?: number;
  imageScale?: number;
  receipt?: ReceiptPayload;
  freeText?: FreeTextPayload;
  codePreview?: { codeType: 'QR' | 'CODE128' | 'EAN13' | 'EAN8'; value: string };
  documentPreview?: {
    filename: string;
    extension: string;
    textContent?: string;
    imageDataUrl?: string;
  };
}

function formatLinePair(left: string, right: string, width: number): string {
  const l = left.trim();
  const r = right.trim();
  const maxLeft = Math.max(4, width - r.length - 1);
  const trimmed = l.length > maxLeft ? `${l.slice(0, maxLeft - 1)}…` : l;
  const spaces = Math.max(1, width - trimmed.length - r.length);
  return `${trimmed}${' '.repeat(spaces)}${r}`;
}

export function ThermalPreview({
  mode,
  paperWidthMm,
  density = 2,
  imageScale = 100,
  receipt,
  freeText,
  codePreview,
  documentPreview,
}: ThermalPreviewProps) {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const qrValue =
    mode === 'receipt'
      ? receipt?.qr_text?.trim() ?? ''
      : mode === 'text'
        ? freeText?.qr_text?.trim() ?? ''
        : mode === 'code' && codePreview?.codeType === 'QR'
          ? codePreview.value.trim()
          : '';

  useEffect(() => {
    let active = true;
    if (!qrValue) {
      setQrDataUrl('');
      return;
    }
    QRCode.toDataURL(qrValue, {
      width: 144,
      margin: 1,
      color: { dark: '#18181B', light: '#FFFDF9' },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [qrValue]);

  const cols = paperWidthMm === 58 ? 32 : 48;
  const paperWidthClass = paperWidthMm === 58 ? 'w-[264px]' : 'w-[348px]';
  const inkClass =
    density === 0
      ? 'opacity-75'
      : density === 1
        ? 'opacity-90'
        : density >= 3
          ? 'opacity-100 font-medium'
          : 'opacity-95';

  const now = new Date();
  const dateTimeStr = `${now.toLocaleDateString('de-DE')} ${now.toLocaleTimeString('de-DE', {
    hour: '2-digit',
    minute: '2-digit',
  })}`;

  const renderReceipt = () => {
    if (!receipt) return null;
    const subtotal = receipt.items.reduce(
      (sum, item) => sum + Math.max(1, item.qty) * Math.max(0, item.price),
      0
    );
    const total = Math.max(0, subtotal - Math.max(0, receipt.discount || 0));
    const net = receipt.tax_rate > 0 ? total / (1 + receipt.tax_rate / 100) : total;
    const tax = total - net;
    const alignClass =
      receipt.header_align === 'left'
        ? 'text-left'
        : receipt.header_align === 'right'
          ? 'text-right'
          : 'text-center';

    return (
      <div className={`space-y-2 ${inkClass}`}>
        {receipt.logo_data_url && (
          <div className="flex justify-center pb-1">
            <img
              src={receipt.logo_data_url}
              alt="Logo"
              style={{ width: `${imageScale}%` }}
              className="max-h-16 max-w-[180px] object-contain grayscale contrast-150"
            />
          </div>
        )}
        <div className={alignClass}>
          {receipt.company_name && (
            <div className="text-[15px] font-bold tracking-tight uppercase leading-tight">
              {receipt.company_name}
            </div>
          )}
          {receipt.company_address && (
            <div className="text-[11px] whitespace-pre-line text-zinc-700 mt-0.5">
              {receipt.company_address}
            </div>
          )}
          {receipt.heading && (
            <div className="text-[12px] font-bold mt-1.5 tracking-wide">{receipt.heading}</div>
          )}
        </div>

        <div className="text-[11px] text-zinc-600">{'-'.repeat(cols)}</div>
        {receipt.show_datetime && (
          <>
            <div className="text-[11px] whitespace-pre">
              {formatLinePair('Datum/Zeit:', dateTimeStr, cols)}
            </div>
            <div className="text-[11px] text-zinc-600">{'-'.repeat(cols)}</div>
          </>
        )}

        <div className="space-y-0.5 text-[11px]">
          {receipt.items.map((item, idx) => {
            const lineTotal = Math.max(1, item.qty) * Math.max(0, item.price);
            const label = item.qty > 1 ? `${item.qty}x ${item.name}` : item.name;
            return (
              <div key={idx} className="whitespace-pre">
                {formatLinePair(label, `${lineTotal.toFixed(2)} EUR`, cols)}
              </div>
            );
          })}
        </div>

        <div className="text-[11px] text-zinc-600">{'-'.repeat(cols)}</div>
        <div className="space-y-0.5 text-[11px]">
          <div className="whitespace-pre">
            {formatLinePair('Zwischensumme:', `${subtotal.toFixed(2)} EUR`, cols)}
          </div>
          {receipt.discount > 0 && (
            <div className="whitespace-pre">
              {formatLinePair('Rabatt:', `-${receipt.discount.toFixed(2)} EUR`, cols)}
            </div>
          )}
          {receipt.tax_rate > 0 && (
            <div className="whitespace-pre">
              {formatLinePair(`inkl. MwSt (${receipt.tax_rate}%):`, `${tax.toFixed(2)} EUR`, cols)}
            </div>
          )}
        </div>

        <div className="text-[11px] text-zinc-700">{'='.repeat(cols)}</div>
        <div className="text-[14px] font-bold whitespace-pre leading-snug">
          {formatLinePair('GESAMT', `${total.toFixed(2)} EUR`, Math.floor(cols * 0.86))}
        </div>
        <div className="text-[11px] text-zinc-700">{'='.repeat(cols)}</div>

        {qrDataUrl && (
          <div className="flex justify-center pt-1.5">
            <img src={qrDataUrl} alt="QR-Code" className="w-24 h-24" />
          </div>
        )}
        {receipt.barcode_type && receipt.barcode_type !== 'NONE' && receipt.barcode_value && (
          <BarcodeSvg type={receipt.barcode_type} value={receipt.barcode_value} />
        )}
        {receipt.footer && (
          <div className="text-[11px] text-center whitespace-pre-line pt-1 text-zinc-800">
            {receipt.footer}
          </div>
        )}
      </div>
    );
  };

  const renderFreeText = () => {
    if (!freeText) return null;
    const alignClass =
      freeText.align === 'center'
        ? 'text-center'
        : freeText.align === 'right'
          ? 'text-right'
          : 'text-left';
    const sizeClass =
      freeText.size === 'large'
        ? 'text-[17px] leading-tight'
        : freeText.size === 'double_height'
          ? 'text-[14px] leading-snug'
          : freeText.size === 'double_width'
            ? 'text-[13px] tracking-wider'
            : 'text-[11.5px] leading-relaxed';

    return (
      <div className={`space-y-2.5 ${inkClass}`}>
        {freeText.logo_data_url && (
          <div className="flex justify-center">
            <img
              src={freeText.logo_data_url}
              alt="Logo"
              style={{ width: `${imageScale}%` }}
              className="max-h-16 max-w-[180px] object-contain grayscale contrast-150"
            />
          </div>
        )}
        {freeText.heading && (
          <div className={`text-[14px] font-bold uppercase ${alignClass}`}>{freeText.heading}</div>
        )}
        <div
          className={`whitespace-pre-wrap break-words ${alignClass} ${sizeClass} ${
            freeText.bold ? 'font-bold' : 'font-normal'
          } ${freeText.italic ? 'italic underline underline-offset-2' : ''}`}
        >
          {freeText.text || 'Vorschautext...'}
        </div>
        {freeText.divider && <div className="text-[11px] text-zinc-600">{'-'.repeat(cols)}</div>}
        {qrDataUrl && (
          <div className="flex justify-center pt-1">
            <img src={qrDataUrl} alt="QR-Code" className="w-24 h-24" />
          </div>
        )}
        {freeText.barcode_type && freeText.barcode_type !== 'NONE' && freeText.barcode_value && (
          <BarcodeSvg type={freeText.barcode_type} value={freeText.barcode_value} />
        )}
      </div>
    );
  };

  const renderCode = () => {
    if (!codePreview) return null;
    return (
      <div className={`py-4 flex flex-col items-center space-y-2 ${inkClass}`}>
        {codePreview.codeType === 'QR' && qrDataUrl && (
          <img src={qrDataUrl} alt="QR" className="w-32 h-32" />
        )}
        {codePreview.codeType !== 'QR' && (
          <BarcodeSvg type={codePreview.codeType} value={codePreview.value} />
        )}
        {codePreview.codeType === 'QR' && (
          <div className="text-[10px] text-zinc-600 text-center break-all">{codePreview.value}</div>
        )}
      </div>
    );
  };

  const renderDocument = () => {
    if (!documentPreview) return null;
    return (
      <div className={`space-y-2 ${inkClass}`}>
        <div className="text-[11px] font-bold text-center border-b border-zinc-300 pb-1.5">
          {documentPreview.filename}
        </div>
        {documentPreview.imageDataUrl ? (
          <div className="flex justify-center">
            <img
              src={documentPreview.imageDataUrl}
              alt={documentPreview.filename}
              style={{ width: `${imageScale}%` }}
              className="object-contain grayscale contrast-150"
            />
          </div>
        ) : documentPreview.textContent !== undefined ? (
          <pre className="text-[10.5px] whitespace-pre-wrap break-words leading-snug">
            {documentPreview.textContent.slice(0, 1200)}
          </pre>
        ) : (
          <div className="py-8 text-center text-[11px] text-zinc-600 border border-dashed border-zinc-300 px-3">
            Raster-Vorschau ({documentPreview.extension.toUpperCase()}) · Skaliert auf{' '}
            {paperWidthMm === 58 ? '384 px' : '576 px'} Thermodruckbreite
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="bg-[#ECECEF] rounded-xl p-5 flex flex-col items-center justify-start min-h-[440px] border border-zinc-200/70">
      <div className="text-xs text-zinc-500 mb-3 font-mono">
        {paperWidthMm} mm Thermopapier · {cols} Z. · Dichte {density}
      </div>
      <div
        className={`${paperWidthClass} bg-[#FFFDF9] text-zinc-900 px-4 py-5 shadow-[0_6px_24px_rgba(24,24,27,0.08)] font-mono border border-zinc-200/80`}
      >
        {mode === 'receipt' && renderReceipt()}
        {mode === 'text' && renderFreeText()}
        {mode === 'code' && renderCode()}
        {mode === 'document' && renderDocument()}
        <div className="mt-5 pt-2.5 border-t border-dashed border-zinc-300 flex items-center justify-between text-[10px] text-zinc-400">
          <span>
            {(mode === 'receipt' ? receipt?.auto_cut : freeText?.auto_cut ?? true)
              ? 'Papierschnitt (GS V)'
              : 'Vorschub ohne Schnitt'}
          </span>
          <span>ESC/POS</span>
        </div>
      </div>
    </div>
  );
}
