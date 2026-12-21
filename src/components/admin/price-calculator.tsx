"use client";

import { useState } from "react";
import { Calculator, ChevronDown } from "lucide-react";
import { useI18n } from "@/i18n/client";
import { useCurrency } from "@/lib/currency-context";
import { format } from "@/i18n/format";
import type { Locale } from "@/i18n/config";

// ========================================================
// Price determiner: from what a product costs in China to a selling price
// that still leaves the wanted profit after every fee.
//
//   cost (XAF)      = yuan × rate × (1 + buy fee)          buying the yuan
//   received (XAF)  = price × (1 − withdraw %) − withdraw fixed
//   profit          = received − cost   (wanted: profit % of cost)
//   → price         = (cost × (1 + profit %) + fixed ÷ qty) ÷ (1 − withdraw %)
//
// The fixed withdrawal fee is charged once per withdrawal; it is spread over
// the tier's minimum quantity, the smallest order sold at that price, so every
// order in the tier makes at least the wanted profit.
// ========================================================

export type CalcSettings = { cnyRate: number; buyFeePct: number; withdrawPct: number; withdrawFixed: number };

export const DEFAULT_SETTINGS: CalcSettings = { cnyRate: 98, buyFeePct: 3, withdrawPct: 3.2, withdrawFixed: 50 };
const STORAGE_KEY = "aw-price-calc-settings";

export function sellingPrice(buyCny: number, profitPct: number, qty: number, s: CalcSettings) {
  const cost = buyCny * s.cnyRate * (1 + s.buyFeePct / 100);
  const price = (cost * (1 + profitPct / 100) + s.withdrawFixed / Math.max(1, qty)) / (1 - s.withdrawPct / 100);
  const withdrawFee = price * (s.withdrawPct / 100) + s.withdrawFixed / Math.max(1, qty);
  return { cost, price, withdrawFee, profit: price - withdrawFee - cost };
}

const T = {
  en: {
    title: "Price determiner",
    subtitle: "From the China price to a selling price that keeps your profit after all fees.",
    buy: "Buying price (¥ per unit)",
    profit: "Wanted profit (% of cost)",
    tier: "For tier",
    tierLabel: "{min}+ units",
    settings: "Rates and fees",
    rate: "1 ¥ = … FCFA",
    buyFee: "Yuan purchase fee (%)",
    wPct: "Withdrawal fee (%)",
    wFixed: "Withdrawal fee (FCFA, fixed)",
    reset: "Reset",
    cost: "Cost to buy (yuan + fee)",
    fees: "Withdrawal fees",
    yourProfit: "Your profit",
    sell: "Selling price per unit",
    usd: "Saved as {usd} (1 USD = {rate} FCFA)",
    fixedNote: "The fixed {fixed} FCFA withdrawal fee is spread over the tier's minimum quantity ({qty}).",
    apply: "Use this price for the tier",
    applied: "Price applied ✓",
  },
  fr: {
    title: "Calculateur de prix",
    subtitle: "Du prix en Chine au prix de vente qui garde votre bénéfice après tous les frais.",
    buy: "Prix d'achat (¥ par unité)",
    profit: "Bénéfice voulu (% du coût)",
    tier: "Pour le palier",
    tierLabel: "{min}+ unités",
    settings: "Taux et frais",
    rate: "1 ¥ = … FCFA",
    buyFee: "Frais d'achat du yuan (%)",
    wPct: "Frais de retrait (%)",
    wFixed: "Frais de retrait (FCFA, fixe)",
    reset: "Réinitialiser",
    cost: "Coût d'achat (yuan + frais)",
    fees: "Frais de retrait",
    yourProfit: "Votre bénéfice",
    sell: "Prix de vente par unité",
    usd: "Enregistré comme {usd} (1 USD = {rate} FCFA)",
    fixedNote: "Les {fixed} FCFA fixes de retrait sont répartis sur la quantité minimum du palier ({qty}).",
    apply: "Utiliser ce prix pour le palier",
    applied: "Prix appliqué ✓",
  },
  es: {
    title: "Calculadora de precios",
    subtitle: "Del precio en China a un precio de venta que mantiene tu ganancia tras todas las comisiones.",
    buy: "Precio de compra (¥ por unidad)",
    profit: "Ganancia deseada (% del costo)",
    tier: "Para el nivel",
    tierLabel: "{min}+ unidades",
    settings: "Tasas y comisiones",
    rate: "1 ¥ = … FCFA",
    buyFee: "Comisión de compra del yuan (%)",
    wPct: "Comisión de retiro (%)",
    wFixed: "Comisión de retiro (FCFA, fija)",
    reset: "Restablecer",
    cost: "Costo de compra (yuan + comisión)",
    fees: "Comisiones de retiro",
    yourProfit: "Tu ganancia",
    sell: "Precio de venta por unidad",
    usd: "Guardado como {usd} (1 USD = {rate} FCFA)",
    fixedNote: "Los {fixed} FCFA fijos de retiro se reparten sobre la cantidad mínima del nivel ({qty}).",
    apply: "Usar este precio para el nivel",
    applied: "Precio aplicado ✓",
  },
  zh: {
    title: "定价计算器",
    subtitle: "根据中国采购价，算出扣除所有费用后仍保留目标利润的售价。",
    buy: "采购价（每件 ¥）",
    profit: "目标利润（占成本 %）",
    tier: "适用档位",
    tierLabel: "{min} 件起",
    settings: "汇率与费用",
    rate: "1 ¥ = … FCFA",
    buyFee: "购汇手续费（%）",
    wPct: "提现手续费（%）",
    wFixed: "提现固定费用（FCFA）",
    reset: "重置",
    cost: "采购成本（人民币 + 手续费）",
    fees: "提现费用",
    yourProfit: "您的利润",
    sell: "每件售价",
    usd: "保存为 {usd}（1 USD = {rate} FCFA）",
    fixedNote: "固定的 {fixed} FCFA 提现费用按该档位最小数量（{qty}）分摊。",
    apply: "将此价格用于该档位",
    applied: "已应用 ✓",
  },
} satisfies Record<Locale, Record<string, string>>;

export function PriceCalculator({
  tiers,
  onApply,
}: {
  tiers: { minQuantity: number }[];
  onApply: (tierIndex: number, priceUsd: number) => void;
}) {
  const { locale } = useI18n();
  const L = T[locale];
  const { currencies } = useCurrency();
  const xafPerUsd = currencies.find((c) => c.code === "XAF")?.perUsd ?? 607.4;

  const [open, setOpen] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [buy, setBuy] = useState("");
  const [profit, setProfit] = useState("30");
  const [tier, setTier] = useState(0);
  const [applied, setApplied] = useState(false);
  // Rates change: the admin's last values are remembered on this device.
  // (Only rendered in the product dialog, after the page has loaded.)
  const [s, setS] = useState<CalcSettings>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      if (saved && typeof saved === "object") return { ...DEFAULT_SETTINGS, ...saved };
    } catch {
      // storage blocked: defaults
    }
    return DEFAULT_SETTINGS;
  });
  const updateSetting = (key: keyof CalcSettings, value: string) => {
    const next = { ...s, [key]: Number(value) || 0 };
    setS(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // storage blocked
    }
  };

  const tierIndex = Math.min(tier, tiers.length - 1);
  const qty = Math.max(1, tiers[tierIndex]?.minQuantity || 1);
  const buyCny = Number(buy) || 0;
  const r = sellingPrice(buyCny, Number(profit) || 0, qty, s);
  // Stored in USD, rounded up to the cent so rounding never eats the profit.
  const priceUsd = Math.ceil((r.price / xafPerUsd) * 100) / 100;
  const nf = (n: number) => new Intl.NumberFormat(locale === "zh" ? "zh-CN" : locale, { maximumFractionDigits: 0 }).format(Math.round(n));
  const valid = buyCny > 0 && s.withdrawPct < 100;

  const field = "w-full h-9 rounded-[var(--radius-sm)] border border-border bg-surface px-2 text-sm focus:border-brand focus:outline-none";
  const small = "block text-[10px] font-medium text-text-disabled mb-0.5";

  return (
    <div className="rounded-[var(--radius-sm)] border border-brand/30 bg-brand/5">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm font-semibold text-navy"
      >
        <Calculator className="h-4 w-4 text-brand" />
        <span className="flex-1">{L.title}</span>
        <ChevronDown className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div className="space-y-3 border-t border-brand/20 px-3 pb-3 pt-2.5">
          <p className="text-xs text-text-secondary">{L.subtitle}</p>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <div>
              <label className={small}>{L.buy}</label>
              <input type="number" min={0} step="0.01" value={buy} onChange={(e) => { setBuy(e.target.value); setApplied(false); }} className={field} placeholder="0" />
            </div>
            <div>
              <label className={small}>{L.profit}</label>
              <input type="number" min={0} step="1" value={profit} onChange={(e) => { setProfit(e.target.value); setApplied(false); }} className={field} />
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label className={small}>{L.tier}</label>
              <select value={tierIndex} onChange={(e) => { setTier(Number(e.target.value)); setApplied(false); }} className={field}>
                {tiers.map((t, i) => (
                  <option key={i} value={i}>{format(L.tierLabel, { min: Math.max(1, t.minQuantity || 1) })}</option>
                ))}
              </select>
            </div>
          </div>

          <button type="button" onClick={() => setShowSettings(!showSettings)} className="text-xs font-medium text-brand hover:underline">
            {L.settings} {showSettings ? "▴" : "▾"}
          </button>
          {showSettings && (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div><label className={small}>{L.rate}</label><input type="number" min={0} step="0.01" value={s.cnyRate} onChange={(e) => updateSetting("cnyRate", e.target.value)} className={field} /></div>
              <div><label className={small}>{L.buyFee}</label><input type="number" min={0} step="0.1" value={s.buyFeePct} onChange={(e) => updateSetting("buyFeePct", e.target.value)} className={field} /></div>
              <div><label className={small}>{L.wPct}</label><input type="number" min={0} max={99} step="0.1" value={s.withdrawPct} onChange={(e) => updateSetting("withdrawPct", e.target.value)} className={field} /></div>
              <div><label className={small}>{L.wFixed}</label><input type="number" min={0} step="1" value={s.withdrawFixed} onChange={(e) => updateSetting("withdrawFixed", e.target.value)} className={field} /></div>
              <button type="button" onClick={() => { setS(DEFAULT_SETTINGS); try { localStorage.removeItem(STORAGE_KEY); } catch {} }} className="col-span-2 justify-self-start text-xs text-text-secondary hover:text-navy sm:col-span-4">
                {L.reset}
              </button>
            </div>
          )}

          {valid && (
            <div className="rounded-[var(--radius-sm)] bg-surface p-3 text-sm">
              <dl className="space-y-1">
                <div className="flex justify-between"><dt className="text-text-secondary">{L.cost}</dt><dd>{nf(r.cost)} FCFA</dd></div>
                <div className="flex justify-between"><dt className="text-text-secondary">{L.fees}</dt><dd>{nf(r.withdrawFee)} FCFA</dd></div>
                <div className="flex justify-between"><dt className="text-text-secondary">{L.yourProfit}</dt><dd className="font-medium text-success">{nf(r.profit)} FCFA</dd></div>
                <div className="flex justify-between border-t border-border pt-1.5 text-base font-bold text-navy"><dt>{L.sell}</dt><dd>{nf(r.price)} FCFA</dd></div>
              </dl>
              <p className="mt-1 text-xs text-text-disabled">{format(L.usd, { usd: `$${priceUsd.toFixed(2)}`, rate: nf(xafPerUsd) })}</p>
              {s.withdrawFixed > 0 && <p className="mt-0.5 text-xs text-text-disabled">{format(L.fixedNote, { fixed: nf(s.withdrawFixed), qty })}</p>}
              <button
                type="button"
                onClick={() => { onApply(tierIndex, priceUsd); setApplied(true); }}
                className="mt-2.5 h-9 w-full rounded-full bg-brand px-4 text-sm font-semibold text-white transition-opacity hover:opacity-90"
              >
                {applied ? L.applied : L.apply}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
