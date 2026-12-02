import React from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  FileText,
  Printer,
  Clock,
  Phone,
  WhatsappLogo,
  CheckCircle,
  MapPin,
  EnvelopeSimple,
  ShieldCheck,
  Star,
  FilePdf,
} from '@phosphor-icons/react/dist/ssr';
import { getFaqSchema } from '@/lib/geo-aeo-schemas';
import { AeoFaqSection } from '@/components/storefront/AeoFaqSection';

export const metadata: Metadata = {
  title: 'Document Printing Near Me London | A4/A3 & Binding | Print Today',
  description:
    'Document printing and photocopying near you in London. A4 & A3 black & white and colour, wire binding, booklet stapling. Walk in at 75 Green St, E7.',
  alternates: {
    canonical: 'https://www.printtodayuk.com/document-printing-near-me',
  },
  openGraph: {
    title: 'Document Printing Near Me London | Print Today UK',
    description:
      'Fast document printing, photocopying, and wire binding near you in London. Walk in at 75 Green St E7 or email your PDF.',
    url: 'https://www.printtodayuk.com/document-printing-near-me',
    siteName: 'Print Today UK',
    locale: 'en_GB',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Document Printing Near Me London | Print Today UK',
    description:
      'Fast document printing, photocopying, and wire binding in London. Walk in at 75 Green St E7.',
    site: '@printtodayuk',
  },
};

interface A4PriceRow {
  paperType: string;
  colour: 'B&W' | 'COLOUR';
  tier1to25: string;
  tier26to100: string;
  tier101to500: string;
  tier501to1000: string;
  tier1001Plus: string;
}

const A4_DOCUMENT_PRICING: A4PriceRow[] = [
  {
    paperType: 'White 80gsm',
    colour: 'B&W',
    tier1to25: '£0.42',
    tier26to100: '£0.37',
    tier101to500: '£0.32',
    tier501to1000: '£0.29',
    tier1001Plus: '£0.27',
  },
  {
    paperType: 'White 80gsm',
    colour: 'COLOUR',
    tier1to25: '£0.90',
    tier26to100: '£0.75',
    tier101to500: '£0.55',
    tier501to1000: '£0.45',
    tier1001Plus: '£0.35',
  },
  {
    paperType: 'White 90gsm',
    colour: 'B&W',
    tier1to25: '£0.44',
    tier26to100: '£0.39',
    tier101to500: '£0.33',
    tier501to1000: '£0.31',
    tier1001Plus: '£0.29',
  },
  {
    paperType: 'White 90gsm',
    colour: 'COLOUR',
    tier1to25: '£0.90',
    tier26to100: '£0.80',
    tier101to500: '£0.62',
    tier501to1000: '£0.47',
    tier1001Plus: '£0.37',
  },
  {
    paperType: 'White 160gsm',
    colour: 'B&W',
    tier1to25: '£0.48',
    tier26to100: '£0.42',
    tier101to500: '£0.40',
    tier501to1000: '£0.35',
    tier1001Plus: '£0.31',
  },
  {
    paperType: 'White 160gsm',
    colour: 'COLOUR',
    tier1to25: '£0.92',
    tier26to100: '£0.82',
    tier101to500: '£0.64',
    tier501to1000: '£0.49',
    tier1001Plus: '£0.39',
  },
  {
    paperType: 'White 170gsm',
    colour: 'B&W',
    tier1to25: '£0.48',
    tier26to100: '£0.44',
    tier101to500: '£0.40',
    tier501to1000: '£0.35',
    tier1001Plus: '£0.31',
  },
  {
    paperType: 'White 170gsm',
    colour: 'COLOUR',
    tier1to25: '£0.95',
    tier26to100: '£0.85',
    tier101to500: '£0.70',
    tier501to1000: '£0.57',
    tier1001Plus: '£0.47',
  },
];

const DOCUMENT_FAQS = [
  {
    question: 'Where can I print documents near me today in London?',
    answer:
      'You can print documents immediately in London at Print Today UK, located at 75 Green Street, London, E7 8JF. Walk in with a USB drive, send your PDF via WhatsApp (+44 7969 559746), or email artwork@printtodayuk.com for instant printing.',
  },
  {
    question: 'Do you offer document wire binding and thesis printing?',
    answer:
      'Yes. We provide Wire-O metal spiral binding with clear protective front acetate covers and heavy card backing. Suitable for university dissertations, pitch decks, corporate reports, and training manuals. Laminating & binding are charged separately.',
  },
  {
    question: 'Can I print A4 and A3 documents in full colour or black and white?',
    answer:
      'Yes. We print A4 and A3 documents on premium White 80gsm, 90gsm, 160gsm, and 170gsm paper stocks in crisp high-contrast B&W or rich full colour.',
  },
  {
    question: 'Is there a minimum page count or service charge for document printing?',
    answer:
      'There is no minimum page count — you can print from 1–25 pages up to 1,001+ pages with tiered volume pricing. All print orders are subject to a standard £2.50 service charge, and laminating & binding are charged separately.',
  },
];

export default function DocumentPrintingPage() {
  const faqSchema = getFaqSchema(DOCUMENT_FAQS);

  return (
    <div className="bg-[#fbfcfd] min-h-screen font-sans text-slate-900">
      {/* Schema.org FAQPage Structured Data */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema) }}
      />

      {/* 1. Hero Section */}
      <div className="bg-gradient-to-b from-slate-100 via-white to-slate-50 border-b border-slate-200/80 py-10 sm:py-16">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          <nav className="flex items-center gap-1.5 text-xs text-slate-500 mb-6" aria-label="Breadcrumb">
            <Link href="/" className="hover:text-[#012169] transition-colors">
              Home
            </Link>
            <span className="text-slate-300">/</span>
            <span className="font-bold text-slate-900" aria-current="page">
              Document Printing Near Me
            </span>
          </nav>

          <div className="max-w-3xl">
            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-blue-100 text-[#012169] text-xs font-black uppercase tracking-wider mb-4 shadow-2xs">
              <Printer weight="fill" className="h-4 w-4 text-[#C8102E]" />
              <span>Same-Hour Walk-In &bull; 75 Green St, London E7 8JF</span>
            </div>

            <h1 className="text-3xl sm:text-5xl font-black text-slate-900 tracking-tight leading-tight">
              Document Printing &amp; Photocopying Near Me
            </h1>

            <p className="mt-4 text-base sm:text-lg text-slate-600 leading-relaxed">
              Need documents, presentations, contracts, training manuals, or university dissertations printed right now? Walk into our London shop, bring a USB, or send your PDF via WhatsApp or email for instant collection within 15 minutes.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3">
              <a
                href="mailto:artwork@printtodayuk.com?subject=Document%20Print%20Order&body=Hi%2C%20please%20find%20attached%20my%20PDF%20document%20for%20printing.%0A%0AOrder%20Details%3A%0A-%20A4%20or%20A3%3A%20%0A-%20Colour%20or%20Black%26White%3A%20%0A-%20Copies%3A%20%0A-%20Binding%3A%20%0A-%20Collect%20time%3A%20"
                className="inline-flex items-center gap-2 px-6 py-3.5 rounded-xl bg-[#012169] hover:bg-[#0A358C] text-white text-sm font-bold shadow-md hover:shadow-lg transition-all"
              >
                <FilePdf weight="fill" className="h-5 w-5 text-red-400" />
                <span>Email PDF &bull; Ready in 15 Mins</span>
              </a>

              <a
                href="https://wa.me/447969559746?text=Hi%20Print%20Today%20UK%2C%20I%20have%20a%20document%20PDF%20to%20print."
                target="_blank"
                rel="noopener noreferrer"
                data-loc="document_printing"
                className="inline-flex items-center gap-2 px-6 py-3.5 rounded-xl bg-[#25D366] hover:bg-[#20bd5a] text-white text-sm font-black shadow-md hover:shadow-lg transition-all"
              >
                <WhatsappLogo weight="fill" className="h-5 w-5" />
                <span>Send PDF via WhatsApp</span>
              </a>

              <a
                href="tel:03300103521"
                data-loc="document_printing"
                className="inline-flex items-center gap-2 px-5 py-3.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-sm font-bold shadow-2xs transition-colors"
              >
                <Phone weight="fill" className="h-4 w-4 text-[#012169]" />
                <span>0330 010 3521</span>
              </a>
            </div>
          </div>
        </div>
      </div>

      {/* 2. Walk-In Information Bar */}
      <div className="border-b border-slate-200 bg-white py-4">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-wrap items-center justify-between gap-4 text-xs font-bold text-slate-700">
          <div className="flex items-center gap-2">
            <Clock weight="fill" className="h-4 w-4 text-[#C8102E]" />
            <span>Open Mon–Fri 7am–8pm, Sat 8am–5pm, Sun 8am–4pm</span>
          </div>
          <div className="flex items-center gap-2">
            <CheckCircle weight="fill" className="h-4 w-4 text-emerald-600" />
            <span>Printed While You Wait (Small Runs)</span>
          </div>
          <div className="flex items-center gap-2">
            <MapPin weight="fill" className="h-4 w-4 text-[#012169]" />
            <span>75 Green Street, London E7 8JF</span>
          </div>
        </div>
      </div>

      {/* 3. Document Pricing Table */}
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <div className="text-center max-w-2xl mx-auto mb-8">
          <h2 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
            A4 Document Printing Prices
          </h2>
          <p className="mt-2 text-xs sm:text-sm text-slate-600">
            Clear, transparent per-page pricing across 80gsm–170gsm paper stocks. Bulk discounts applied automatically.
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200/90 bg-white shadow-md overflow-hidden">
          <div className="bg-[#012169] px-5 py-3.5 text-center border-b-4 border-[#C8102E]">
            <h3 className="text-lg sm:text-xl font-black text-white tracking-tight uppercase">
              A4 Printing
            </h3>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-900 font-extrabold">
                  <th className="px-4 py-3.5">Paper Type</th>
                  <th className="px-4 py-3.5 text-center">Colour</th>
                  <th className="px-3 py-3.5 text-center">1 – 25 Pages</th>
                  <th className="px-3 py-3.5 text-center">26 – 100 Pages</th>
                  <th className="px-3 py-3.5 text-center">101 – 500 Pages</th>
                  <th className="px-3 py-3.5 text-center">501 – 1,000 Pages</th>
                  <th className="px-3 py-3.5 text-center bg-blue-50/70 text-[#012169]">1,001+ Pages</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/80 font-medium text-slate-700">
                {A4_DOCUMENT_PRICING.map((row, idx) => (
                  <tr
                    key={`${row.paperType}-${row.colour}-${idx}`}
                    className={`transition-colors hover:bg-slate-50 ${
                      row.colour === 'COLOUR' ? 'bg-slate-50/40' : 'bg-white'
                    }`}
                  >
                    <td className="px-4 py-3.5 font-bold text-slate-900 whitespace-nowrap">
                      {row.paperType}
                    </td>
                    <td className="px-4 py-3.5 text-center whitespace-nowrap">
                      <span
                        className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-black tracking-wide ${
                          row.colour === 'COLOUR'
                            ? 'bg-pink-50 text-[#C8102E] border border-pink-200/80'
                            : 'bg-slate-100 text-slate-800 border border-slate-200'
                        }`}
                      >
                        {row.colour}
                      </span>
                    </td>
                    <td className="px-3 py-3.5 text-center font-semibold text-slate-900">
                      {row.tier1to25}
                    </td>
                    <td className="px-3 py-3.5 text-center font-semibold text-slate-900">
                      {row.tier26to100}
                    </td>
                    <td className="px-3 py-3.5 text-center font-semibold text-slate-900">
                      {row.tier101to500}
                    </td>
                    <td className="px-3 py-3.5 text-center font-semibold text-slate-900">
                      {row.tier501to1000}
                    </td>
                    <td className="px-3 py-3.5 text-center font-black text-[#012169] bg-blue-50/40">
                      {row.tier1001Plus}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="bg-slate-900 text-white px-5 py-3.5 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs sm:text-sm font-semibold border-t-4 border-[#C8102E]">
            <span>
              All Print Orders are subject to a standard{' '}
              <strong className="font-black text-amber-300">£2.50 Service Charge</strong>
            </span>
            <span className="text-slate-200">
              Laminating &amp; Binding are charged separately
            </span>
          </div>
        </div>

        {/* AEO Frequently Asked Questions */}
        <div className="mt-14">
          <AeoFaqSection
            title="London Document Printing FAQs"
            subtitle="Fast answers for customers printing PDFs, theses, tickets, pitch decks, and presentations near them."
            badge="Document Printing Q&A"
            faqs={DOCUMENT_FAQS}
          />
        </div>
      </div>
    </div>
  );
}
