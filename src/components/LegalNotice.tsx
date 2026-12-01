import React from "react";
import { X } from "lucide-react";
import { LEGAL_REVIEW_BANNER, type LegalDocument } from "../content/legal";

interface LegalNoticeProps {
  document: LegalDocument;
  onClose: () => void;
}

export const LegalNotice: React.FC<LegalNoticeProps> = ({ document, onClose }) => {
  return (
    <div className="fixed inset-0 z-[80] flex flex-col bg-slate-100" role="dialog" aria-modal="true" aria-labelledby="legal-title">
      <header className="shrink-0 border-b border-slate-200 bg-white px-4 py-3 flex items-center justify-between gap-3">
        <h2 id="legal-title" className="text-base font-extrabold text-slate-900">{document.title}</h2>
        <button
          type="button"
          onClick={onClose}
          className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-slate-200 text-slate-600"
          aria-label="Close"
        >
          <X className="w-4 h-4" />
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <p className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950">{LEGAL_REVIEW_BANNER}</p>
        <p className="mt-3 text-xs text-slate-500">{document.updated}</p>
        <div className="mt-4 space-y-5 max-w-2xl">
          {document.sections.map((section) => (
            <section key={section.heading}>
              <h3 className="text-sm font-bold text-slate-900">{section.heading}</h3>
              {section.paragraphs.map((paragraph) => (
                <p key={paragraph.slice(0, 48)} className="mt-2 text-sm leading-relaxed text-slate-700">{paragraph}</p>
              ))}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
};
