import React, { useState, useContext, useRef, useCallback, useMemo } from 'react'
import { AdminContext } from '../../context/AdminContext'
import { toast } from 'react-toastify'
import axios from 'axios'
import jsPDF from 'jspdf'
import autoTable from 'jspdf-autotable'
import { BRAND_NAME } from '../../brand'
import ExcelJS from 'exceljs'

const peso = (n) =>
  '₱' + Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

const today = () => new Date().toISOString().split('T')[0]

const SectionLabel = ({ children }) => (
  <p className="uppercase tracking-[0.35em] text-[10px] text-blue-400 font-sans mb-2 font-semibold">{children}</p>
)
const Divider = () => <div className="h-px bg-blue-100 mb-6" />

const StatCard = ({ label, value, sub }) => (
  <div className="px-7 py-8 flex flex-col gap-2"
    style={{ background: 'radial-gradient(ellipse at top right, rgba(255,255,255,0.10) 0%, transparent 60%), #2563eb' }}>
    <p className="uppercase tracking-[0.35em] text-[10px] text-blue-200 font-sans font-semibold">{label}</p>
    <p className="text-white font-sans font-black"
      style={{ fontSize: 'clamp(1.25rem, 2.5vw, 1.75rem)', lineHeight: 1, letterSpacing: '-0.03em' }}>
      {value}
    </p>
    {sub && <p className="font-sans text-xs text-blue-200 font-medium">{sub}</p>}
  </div>
)

// ── Highlight Card ─────────────────────────────────────────────────────────────
const HighlightCard = ({ icon, badge, badgeColor, title, value, sub, accent }) => (
  <div className={`bg-white border ${accent || 'border-blue-100'} px-6 py-6 flex flex-col gap-3 relative overflow-hidden`}>
    <div className="flex items-start justify-between gap-2">
      <span className="text-2xl">{icon}</span>
      <span className={`font-sans text-[9px] uppercase tracking-[0.25em] font-black px-2 py-1 ${badgeColor}`}>
        {badge}
      </span>
    </div>
    <div>
      <p className="uppercase tracking-[0.25em] text-[9px] text-neutral-400 font-sans font-semibold mb-1">{title}</p>
      <p className="font-sans font-black text-neutral-900 leading-tight" style={{ fontSize: 'clamp(1rem, 2vw, 1.25rem)', letterSpacing: '-0.02em' }}>
        {value}
      </p>
      {sub && <p className="font-sans text-xs text-neutral-400 mt-1">{sub}</p>}
    </div>
    <div className={`absolute bottom-0 left-0 right-0 h-0.5 ${accent?.replace('border-', 'bg-') || 'bg-blue-200'}`} />
  </div>
)

const FILTER_OPTIONS = ['today', 'week', 'month', 'custom']

// ─── PERIOD LABEL HELPER (shared by print/pdf/excel) ─────────────────────────
const buildPeriodLabel = (summaryRow) => {
  const id = summaryRow?.id ?? {}
  if (id.h != null) return `${id.y}-${String(id.m).padStart(2, '0')}-${String(id.d).padStart(2, '0')} ${String(id.h).padStart(2, '0')}:00`
  if (id.d != null) return `${id.y}-${String(id.m).padStart(2, '0')}-${String(id.d).padStart(2, '0')}`
  if (id.y != null && id.m != null) return `${id.y}-${String(id.m).padStart(2, '0')}`
  return '—'
}

const SalesReport = () => {
  const { backendUrl, aToken, role } = useContext(AdminContext)
  const isAdmin = role === 'admin'

  const [preset,      setPreset]      = useState('month')
  const [from,        setFrom]        = useState(today())
  const [to,          setTo]          = useState(today())
  const [branchId,    setBranchId]    = useState('')
  const [report,      setReport]      = useState(null)
  const [loading,     setLoading]     = useState(false)
  const [pdfLoading,  setPdfLoading]  = useState(false)
  const [excelLoading, setExcelLoading] = useState(false)
  const reportRef = useRef()

  const fetchReport = useCallback(async () => {
    setLoading(true)
    try {
      const params = { preset: preset === 'custom' ? undefined : preset }
      if (preset === 'custom') { params.from = from; params.to = to }
      if (isAdmin && branchId) params.branchId = branchId
      const { data } = await axios.get(`${backendUrl}/api/sales/report`, {
        params, headers: { token: aToken },
      })
      if (data.success) setReport({ ...data.data, perBranch: [] })
      else toast.error(data.message)
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to fetch report')
    } finally {
      setLoading(false)
    }
  }, [preset, from, to, branchId, backendUrl, aToken, isAdmin])

  const totals = report?.summary?.reduce(
    (acc, row) => ({
      gross:      acc.gross      + (row.grossTotal      || 0),
      discounted: acc.discounted + (row.discountedTotal || 0),
      vat:        acc.vat        + (row.vatAmount       || 0),
      final:      acc.final      + (row.finalAmount     || 0),
      discount:   acc.discount   + (row.totalDiscount   || 0),
      count:      acc.count      + (row.count           || 0),
    }),
    { gross: 0, discounted: 0, vat: 0, final: 0, discount: 0, count: 0 }
  ) ?? null

  // ── Computed highlights ─────────────────────────────────────────────────────
  const highlights = useMemo(() => {
    if (!report) return null

    const branches = report.perBranch || []
    const bestBranch  = branches.length ? [...branches].sort((a, b) => (b.finalAmount || 0) - (a.finalAmount || 0))[0] : null
    const worstBranch = branches.length > 1 ? [...branches].sort((a, b) => (a.finalAmount || 0) - (b.finalAmount || 0))[0] : null

    const services   = report.perService || []
    const bestService = services.length ? [...services].sort((a, b) => (b.revenue || 0) - (a.revenue || 0))[0] : null

    const promos    = report.promos || []
    const bestPromo = promos.length ? [...promos].sort((a, b) => (b.timesUsed || 0) - (a.timesUsed || 0))[0] : null

    const summary    = report.summary || []
    const bestPeriod = summary.length ? [...summary].sort((a, b) => (b.finalAmount || 0) - (a.finalAmount || 0))[0] : null
    const bestPeriodLabel = bestPeriod ? buildPeriodLabel(bestPeriod) : null

    return { bestBranch, worstBranch, bestService, bestPromo, bestPeriod, bestPeriodLabel }
  }, [report])

  const periodLabel = () => {
    if (preset === 'today') return 'Today'
    if (preset === 'week')  return 'This Week'
    if (preset === 'month') return 'This Month'
    return `${from} → ${to}`
  }

  // ─── PDF EXPORT ──────────────────────────────────────────────────────────
  const handleDownloadPDF = async () => {
    if (!report) return
    setPdfLoading(true)
    try {
      const BLUE = [37, 99, 235]; const BLIGHT = [219, 234, 254]
      const DARK   = [30, 30, 50];   const GRAY   = [120, 120, 140]; const WHITE = [255, 255, 255]
      const label  = periodLabel()
      const doc    = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
      const W      = doc.internal.pageSize.getWidth()

      const addPageDecor = () => {
        doc.setFillColor(...BLUE); doc.rect(0, 0, W, 18, 'F')
        doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.setTextColor(...WHITE)
        doc.text(BRAND_NAME, 14, 11)
        doc.setFont('helvetica', 'normal'); doc.setFontSize(8)
        doc.text('Sales Report', W - 14, 11, { align: 'right' })
        doc.setFillColor(...BLIGHT); doc.rect(0, 287, W, 10, 'F')
        doc.setFontSize(7); doc.setTextColor(...GRAY)
        doc.text(BRAND_NAME + '  •  Confidential', 14, 293)
        doc.text('Page ' + doc.internal.getCurrentPageInfo().pageNumber, W - 14, 293, { align: 'right' })
      }
      addPageDecor()
      doc.setFont('helvetica', 'bold'); doc.setFontSize(18); doc.setTextColor(...DARK); doc.text('Sales Report', 14, 32)
      doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(...GRAY)
      doc.text('Period: ' + label, 14, 38); doc.text('Generated: ' + new Date().toLocaleString('en-PH'), 14, 43)
      doc.setDrawColor(...BLUE); doc.setLineWidth(0.5); doc.line(14, 46, W - 14, 46)
      let y = 52

      const sectionHeader = (title) => {
        if (y > 255) { doc.addPage(); addPageDecor(); y = 28 }
        doc.setFillColor(...BLIGHT); doc.roundedRect(14, y, W - 28, 8, 1, 1, 'F')
        doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(...BLUE)
        doc.text(title.toUpperCase(), 17, y + 5.5); y += 12
      }
      const drawTable = (head, body) => {
        autoTable(doc, {
          startY: y, head: [head], body,
          margin: { left: 14, right: 14 },
          styles: { fontSize: 8, cellPadding: 2.5, textColor: DARK },
          headStyles: { fillColor: BLUE, textColor: WHITE, fontStyle: 'bold' },
          alternateRowStyles: { fillColor: [248, 248, 255] },
          didDrawPage: addPageDecor,
          tableLineColor: [220, 220, 235], tableLineWidth: 0.1,
        })
        y = doc.lastAutoTable.finalY + 8
      }

      if (totals) {
        sectionHeader('Summary')
        const cards = [
          ['Gross Sales', peso(totals.gross)], ['After Discount', peso(totals.discounted)],
          ['VAT Collected', peso(totals.vat)], ['Net Revenue', peso(totals.final)],
          ['Total Discount', peso(totals.discount)], ['Appointments', String(totals.count)],
        ]
        const cardW = (W - 28 - 10) / 3
        cards.forEach(([lbl, val], i) => {
          const cx = 14 + (i % 3) * (cardW + 5); const cy = y + Math.floor(i / 3) * 18
          doc.setFillColor(...WHITE); doc.setDrawColor(...BLUE); doc.setLineWidth(0.3)
          doc.roundedRect(cx, cy, cardW, 14, 1, 1, 'FD')
          doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(...GRAY); doc.text(lbl, cx + 3, cy + 5)
          doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(...DARK); doc.text(val, cx + 3, cy + 11)
        })
        y += 44
      }

      if (highlights) {
        sectionHeader('Highlights')
        const hlRows = []
        if (highlights.bestBranch)  hlRows.push([' Best Branch',    highlights.bestBranch.branchData?.name  || highlights.bestBranch.id,  peso(highlights.bestBranch.finalAmount)])
        if (highlights.worstBranch) hlRows.push([' Needs Attention', highlights.worstBranch.branchData?.name || highlights.worstBranch.id, peso(highlights.worstBranch.finalAmount)])
        if (highlights.bestService) hlRows.push([' Top Service',     highlights.bestService.name,                                           peso(highlights.bestService.revenue)])
        if (highlights.bestPromo)   hlRows.push([' Top Promo',       highlights.bestPromo.id,                                              `${highlights.bestPromo.timesUsed} uses`])
        if (highlights.bestPeriod)  hlRows.push([' Best Period',      highlights.bestPeriodLabel,                                            peso(highlights.bestPeriod.finalAmount)])
        if (hlRows.length) drawTable(['Category', 'Name', 'Value'], hlRows)
      }

      if (report.perBranch?.length) {
        sectionHeader('Per Branch Breakdown')
        drawTable(['Branch', 'Appointments', 'Gross', 'VAT', 'Final'],
          report.perBranch.map(r => [r.branchData?.name || r.id, r.count, peso(r.grossTotal), peso(r.vatAmount), peso(r.finalAmount)]))
      }
      if (report.perService?.length) {
        sectionHeader('Per Service Breakdown')
        drawTable(['Service', 'Times Booked', 'Unit Price', 'Revenue'],
          report.perService.map(r => [r.name, r.count, peso(r.price), peso(r.revenue)]))
      }
      if (report.kgRevenue) {
        sectionHeader('KG Rate Revenue')
        drawTable(['Total KG Revenue', 'Total KG Processed', 'Avg KG Charge / Appointment'],
          [[peso(report.kgRevenue.totalKgRevenue), report.kgRevenue.totalKg + ' kg', peso(report.kgRevenue.avgKgPrice)]])
      }
      if (report.promos?.length) {
        sectionHeader('Promo Code Usage')
        drawTable(['Code', 'Type', 'Value', 'Times Used', 'Total Discount', 'Total Final'],
          report.promos.map(r => [r.id, r.discountType, r.discountType === 'percent' ? r.discountValue + '%' : peso(r.discountValue), r.timesUsed, peso(r.totalDiscount), peso(r.totalFinal)]))
      }
      if (report.summary?.length) {
        sectionHeader('Period Summary')
        drawTable(['Period', 'Orders', 'Gross', 'Discount', 'VAT', 'Final'],
          report.summary.map(r => [
            buildPeriodLabel(r),
            r.count, peso(r.grossTotal), peso(r.totalDiscount), peso(r.vatAmount), peso(r.finalAmount),
          ]))
      }

      // Download instead of opening in new tab
      const filename = `${BRAND_NAME.replace(/\s+/g, '-').toLowerCase()}-sales-${Date.now()}.pdf`
      doc.save(filename)
      toast.success('PDF downloaded')
    } catch (e) {
      console.error('[SalesReport] PDF error:', e)
      toast.error('PDF generation failed')
    } finally {
      setPdfLoading(false)
    }
  }

  // ─── CSV EXPORT ──────────────────────────────────────────────────────────
  const handleExportCSV = () => {
    if (!report) return
    try {
      const lines = []
      const addSection = (title, headers, rows) => {
        lines.push(title); lines.push(headers.join(','))
        rows.forEach(r => lines.push(r.map(v => (typeof v === 'string' && v.includes(',') ? `"${v}"` : v ?? '')).join(',')))
        lines.push('')
      }
      if (totals) addSection('SUMMARY', ['gross','after_discount','vat','final','total_discount','appointments'], [[totals.gross, totals.discounted, totals.vat, totals.final, totals.discount, totals.count]])
      if (highlights?.bestBranch)  addSection('HIGHLIGHTS - BEST BRANCH',  ['name','final_amount'], [[highlights.bestBranch.branchData?.name || highlights.bestBranch.id, highlights.bestBranch.finalAmount]])
      if (highlights?.bestService) addSection('HIGHLIGHTS - TOP SERVICE',   ['name','revenue'],      [[highlights.bestService.name, highlights.bestService.revenue]])
      if (highlights?.bestPromo)   addSection('HIGHLIGHTS - TOP PROMO',     ['code','times_used'],   [[highlights.bestPromo.id, highlights.bestPromo.timesUsed]])
      if (report.perBranch?.length) addSection('PER BRANCH', ['branch','appointments','gross','vat','final'], report.perBranch.map(r => [r.branchData?.name || r.id, r.count, r.grossTotal, r.vatAmount, r.finalAmount]))
      if (report.perService?.length) addSection('PER SERVICE', ['service','times_booked','unit_price','revenue'], report.perService.map(r => [r.name, r.count, r.price, r.revenue]))
      if (report.kgRevenue) addSection('KG REVENUE', ['total_kg_revenue','total_kg','avg_kg_charge'], [[report.kgRevenue.totalKgRevenue, report.kgRevenue.totalKg, report.kgRevenue.avgKgPrice]])
      if (report.promos?.length) addSection('PROMO CODES', ['code','type','value','times_used','total_discount','total_final'], report.promos.map(r => [r.id, r.discountType, r.discountValue, r.timesUsed, r.totalDiscount, r.totalFinal]))
      const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' })
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${BRAND_NAME.replace(/\s+/g, '-').toLowerCase()}-sales-${Date.now()}.csv`
      document.body.appendChild(a); a.click(); document.body.removeChild(a); URL.revokeObjectURL(a.href)
      toast.success('CSV downloaded')
    } catch (e) {
      console.error('[SalesReport] CSV error:', e)
      toast.error('CSV generation failed')
    }
  }

  // ─── EXCEL EXPORT ────────────────────────────────────────────────────────
  const handleExportExcel = async () => {
    if (!report) return
    setExcelLoading(true)
    try {
      const BLUE = 'FF2563EB'; const BLIGHT = 'FFDBEAFE'; const WHITE = 'FFFFFFFF'; const DARK = 'FF1E1E32'; const GRAY = 'FF787890'
      const wb = new ExcelJS.Workbook(); wb.creator = BRAND_NAME; wb.created = new Date()
      const label = periodLabel()
      const addSheet = (name, headers, rows) => {
        const ws = wb.addWorksheet(name)
        ws.mergeCells('A1', String.fromCharCode(64 + headers.length) + '1')
        const tc = ws.getCell('A1'); tc.value = BRAND_NAME + ' — Sales Report'
        tc.font = { name: 'Calibri', size: 14, bold: true, color: { argb: WHITE } }
        tc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BLUE } }
        tc.alignment = { horizontal: 'center', vertical: 'middle' }; ws.getRow(1).height = 28
        ws.mergeCells('A2', String.fromCharCode(64 + headers.length) + '2')
        const sc = ws.getCell('A2'); sc.value = label + '  •  Generated: ' + new Date().toLocaleString('en-PH')
        sc.font = { name: 'Calibri', size: 9, italic: true, color: { argb: GRAY } }
        sc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BLIGHT } }
        sc.alignment = { horizontal: 'center' }; ws.getRow(2).height = 16
        ws.addRow([])
        const headerRow = ws.addRow(headers)
        headerRow.eachCell(cell => {
          cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: WHITE } }
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BLUE } }
          cell.alignment = { horizontal: 'center', vertical: 'middle' }
          cell.border = { top: { style: 'thin', color: { argb: WHITE } }, bottom: { style: 'thin', color: { argb: WHITE } }, left: { style: 'thin', color: { argb: WHITE } }, right: { style: 'thin', color: { argb: WHITE } } }
        }); headerRow.height = 20
        rows.forEach((row, i) => {
          const dr = ws.addRow(row); const isAlt = i % 2 === 1
          dr.eachCell({ includeEmpty: true }, cell => {
            cell.font = { name: 'Calibri', size: 10, color: { argb: DARK } }
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: isAlt ? BLIGHT : WHITE } }
            cell.alignment = { horizontal: typeof cell.value === 'number' ? 'right' : 'left', vertical: 'middle' }
            cell.border = { bottom: { style: 'hair', color: { argb: 'FFD0D0E8' } }, right: { style: 'hair', color: { argb: 'FFD0D0E8' } } }
          }); dr.height = 18
        })
        ws.columns.forEach(col => { let max = 12; col.eachCell({ includeEmpty: false }, cell => { const len = String(cell.value ?? '').length; if (len > max) max = len }); col.width = Math.min(max + 4, 40) })
      }
      if (totals) addSheet('Summary', ['Metric','Value'], [['Gross Sales',peso(totals.gross)],['After Discount',peso(totals.discounted)],['VAT Collected',peso(totals.vat)],['Net Revenue',peso(totals.final)],['Total Discount',peso(totals.discount)],['Appointments',totals.count]])
      if (highlights) addSheet('Highlights', ['Category','Name','Value'], [
        ...(highlights.bestBranch  ? [['Best Branch',    highlights.bestBranch.branchData?.name  || highlights.bestBranch.id,  peso(highlights.bestBranch.finalAmount)]]  : []),
        ...(highlights.worstBranch ? [['Needs Attention', highlights.worstBranch.branchData?.name || highlights.worstBranch.id, peso(highlights.worstBranch.finalAmount)]] : []),
        ...(highlights.bestService ? [['Top Service',    highlights.bestService.name,                                            peso(highlights.bestService.revenue)]]     : []),
        ...(highlights.bestPromo   ? [['Top Promo Code', highlights.bestPromo.id,                                               highlights.bestPromo.timesUsed + ' uses']] : []),
        ...(highlights.bestPeriod  ? [['Best Period',    highlights.bestPeriodLabel,                                             peso(highlights.bestPeriod.finalAmount)]]  : []),
      ])
      if (report.perBranch?.length) addSheet('Per Branch', ['Branch','Appointments','Gross','VAT','Final'], report.perBranch.map(r => [r.branchData?.name || r.id, r.count, peso(r.grossTotal), peso(r.vatAmount), peso(r.finalAmount)]))
      if (report.perService?.length) addSheet('Per Service', ['Service','Times Booked','Unit Price','Revenue'], report.perService.map(r => [r.name, r.count, peso(r.price), peso(r.revenue)]))
      if (report.kgRevenue) addSheet('KG Revenue', ['Total KG Revenue','Total KG','Avg KG Charge'], [[peso(report.kgRevenue.totalKgRevenue), report.kgRevenue.totalKg + ' kg', peso(report.kgRevenue.avgKgPrice)]])
      if (report.promos?.length) addSheet('Promo Codes', ['Code','Type','Value','Times Used','Total Discount','Total Final'], report.promos.map(r => [r.id, r.discountType, r.discountType === 'percent' ? r.discountValue + '%' : peso(r.discountValue), r.timesUsed, peso(r.totalDiscount), peso(r.totalFinal)]))
      if (report.summary?.length) addSheet('Period Summary', ['Period','Orders','Gross','Discount','VAT','Final'], report.summary.map(r => [buildPeriodLabel(r), r.count, peso(r.grossTotal), peso(r.totalDiscount), peso(r.vatAmount), peso(r.finalAmount)]))
      const buffer = await wb.xlsx.writeBuffer()
      const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${BRAND_NAME.replace(/\s+/g, '-').toLowerCase()}-sales-${Date.now()}.xlsx`
      document.body.appendChild(a); a.click(); document.body.removeChild(a); URL.revokeObjectURL(a.href)
      toast.success('Excel downloaded')
    } catch (e) {
      console.error('[SalesReport] Excel error:', e)
      toast.error('Excel generation failed')
    } finally {
      setExcelLoading(false)
    }
  }

  // ─── PRINT (opens dedicated print window with only the report) ─────────────
  const handlePrint = () => {
    if (!report) return
    try {
      const printWindow = window.open('', '_blank', 'width=900,height=750')
      if (!printWindow) {
        toast.error('Please allow pop-ups to print the report')
        return
      }

      const label = periodLabel()
      const genDate = new Date().toLocaleString('en-PH')

      // Build HTML tables
      const summaryRows = totals ? [
        ['Gross Sales',     peso(totals.gross)],
        ['After Discount',  peso(totals.discounted)],
        ['VAT Collected',   peso(totals.vat)],
        ['Net Revenue',     peso(totals.final)],
        ['Total Discount',  peso(totals.discount)],
        ['Appointments',    String(totals.count)],
      ] : []

      const highlightRows = highlights ? [
        highlights.bestBranch  ? ['Best Branch',      highlights.bestBranch.branchData?.name  || highlights.bestBranch.id,  peso(highlights.bestBranch.finalAmount)]  : null,
        highlights.worstBranch ? ['Needs Attention',  highlights.worstBranch.branchData?.name || highlights.worstBranch.id, peso(highlights.worstBranch.finalAmount)] : null,
        highlights.bestService ? ['Top Service',      highlights.bestService.name,                                           peso(highlights.bestService.revenue)]     : null,
        highlights.bestPromo   ? ['Top Promo',        highlights.bestPromo.id,                                              `${highlights.bestPromo.timesUsed} uses`] : null,
        highlights.bestPeriod  ? ['Best Period',      highlights.bestPeriodLabel,                                            peso(highlights.bestPeriod.finalAmount)]  : null,
      ].filter(Boolean) : []

      const perBranchRows = (report.perBranch || []).map(r => [
        r.branchData?.name || r.id, r.count,
        peso(r.grossTotal), peso(r.vatAmount), peso(r.finalAmount),
      ])

      const perServiceRows = (report.perService || []).map(r => [
        r.name, r.count, peso(r.price), peso(r.revenue),
      ])

      const kgRows = report.kgRevenue ? [[
        peso(report.kgRevenue.totalKgRevenue),
        report.kgRevenue.totalKg + ' kg',
        peso(report.kgRevenue.avgKgPrice),
      ]] : []

      const promoRows = (report.promos || []).map(r => [
        r.id, r.discountType,
        r.discountType === 'percent' ? r.discountValue + '%' : peso(r.discountValue),
        r.timesUsed, peso(r.totalDiscount), peso(r.totalFinal),
      ])

      const summaryPeriodRows = (report.summary || []).map(r => [
        buildPeriodLabel(r), r.count, peso(r.grossTotal),
        peso(r.totalDiscount), peso(r.vatAmount), peso(r.finalAmount),
      ])

      const table = (headers, rows, alignRightFrom = 1) => `
        <table>
          <thead>
            <tr>${headers.map((h, i) => `<th class="${i >= alignRightFrom ? 'right' : ''}">${h}</th>`).join('')}</tr>
          </thead>
          <tbody>
            ${rows.length === 0
              ? `<tr><td colspan="${headers.length}" style="text-align:center;color:#999;padding:12px;">No data</td></tr>`
              : rows.map(r => `<tr>${r.map((c, i) => `<td class="${i >= alignRightFrom ? 'right' : ''}">${c ?? ''}</td>`).join('')}</tr>`).join('')
            }
          </tbody>
        </table>`

      const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${BRAND_NAME} — Sales Report</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    html, body {
      font-family: Helvetica, Arial, sans-serif;
      color: #1e1e32;
      font-size: 11px;
      background: #fff;
    }
    @page { size: A4; margin: 14mm; }
    body { padding: 0; }

    h1 {
      font-size: 22px;
      color: #2563eb;
      margin-bottom: 4px;
      letter-spacing: -0.02em;
    }
    .sub { color: #787890; font-size: 10px; margin-bottom: 20px; }
    h2 {
      font-size: 10px;
      text-transform: uppercase;
      letter-spacing: 3px;
      color: #2563eb;
      margin: 22px 0 8px;
      font-weight: bold;
      padding-bottom: 4px;
      border-bottom: 1px solid #dbeafe;
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 8px;
      margin-bottom: 8px;
    }
    .card {
      border: 1px solid #dbeafe;
      padding: 10px 12px;
      background: #f0f7ff;
    }
    .card .label {
      font-size: 8px;
      text-transform: uppercase;
      letter-spacing: 1.5px;
      color: #2563eb;
      margin-bottom: 5px;
      font-weight: bold;
    }
    .card .value { font-size: 14px; font-weight: bold; color: #1e1e32; }

    table {
      width: 100%;
      border-collapse: collapse;
      margin-top: 4px;
    }
    th {
      background: #2563eb;
      color: #fff;
      padding: 7px 8px;
      text-align: left;
      font-size: 9px;
      text-transform: uppercase;
      letter-spacing: 1px;
    }
    th.right { text-align: right; }
    td {
      border-bottom: 1px solid #e5e7eb;
      padding: 7px 8px;
      font-size: 10px;
      color: #1e1e32;
    }
    td.right { text-align: right; }
    tbody tr:nth-child(even) td { background: #f8f9ff; }
    tbody tr:last-child td { border-bottom: none; }

    .footer {
      margin-top: 30px;
      padding-top: 12px;
      border-top: 1px solid #e5e7eb;
      font-size: 9px;
      color: #999;
      text-align: center;
    }
    @media print {
      h2 { page-break-after: avoid; }
      table { page-break-inside: auto; }
      tr { page-break-inside: avoid; page-break-after: auto; }
    }
  </style>
</head>
<body>
  <h1>${BRAND_NAME.toUpperCase()} — Sales Report</h1>
  <p class="sub">Period: ${label} · Generated: ${genDate}</p>

  ${summaryRows.length ? `
    <h2>Summary</h2>
    <div class="grid">
      ${summaryRows.map(([l, v]) => `
        <div class="card">
          <div class="label">${l}</div>
          <div class="value">${v}</div>
        </div>`).join('')}
    </div>` : ''}

  ${highlightRows.length ? `
    <h2>Highlights</h2>
    ${table(['Category', 'Name', 'Value'], highlightRows, 2)}` : ''}

  ${perBranchRows.length ? `
    <h2>Per Branch Breakdown</h2>
    ${table(['Branch', 'Appointments', 'Gross', 'VAT', 'Final'], perBranchRows, 1)}` : ''}

  ${perServiceRows.length ? `
    <h2>Per Service Breakdown</h2>
    ${table(['Service', 'Times Booked', 'Unit Price', 'Revenue'], perServiceRows, 1)}` : ''}

  ${kgRows.length ? `
    <h2>KG Rate Revenue</h2>
    ${table(['Total KG Revenue', 'Total KG Processed', 'Avg KG Charge / Appointment'], kgRows, 0)}` : ''}

  ${promoRows.length ? `
    <h2>Promo Code Usage</h2>
    ${table(['Code', 'Type', 'Value', 'Times Used', 'Total Discount', 'Total Final'], promoRows, 3)}` : ''}

  ${summaryPeriodRows.length ? `
    <h2>Period Summary</h2>
    ${table(['Period', 'Orders', 'Gross', 'Discount', 'VAT', 'Final'], summaryPeriodRows, 1)}` : ''}

  <div class="footer">
    ${BRAND_NAME} · Confidential · This is a system-generated report.
  </div>

  <script>
    window.onload = function () {
      setTimeout(function () {
        try {
          window.focus();
          window.print();
          setTimeout(function () { window.close(); }, 800);
        } catch (e) { console.log('Print cancelled'); }
      }, 300);
    };
  <\/script>
</body>
</html>`

      printWindow.document.open()
      printWindow.document.write(html)
      printWindow.document.close()
    } catch (err) {
      console.error('[SalesReport] Print error:', err)
      toast.error('Print failed')
    }
  }

  const inputClass = "px-4 py-2.5 border border-blue-100 font-sans text-sm text-neutral-700 placeholder-neutral-300 focus:outline-none focus:border-blue-400 transition-colors bg-white"

  return (
    <div style={{ fontFamily: "'Georgia', serif" }} className="min-h-screen bg-neutral-50">

      {/* Blue panel header */}
      <div className="px-10 pt-10 pb-12"
        style={{ background: 'radial-gradient(ellipse at top right, rgba(255,255,255,0.12) 0%, transparent 60%), #2563eb' }}>
        <p className="uppercase tracking-[0.35em] text-[10px] text-blue-200 font-sans mb-3 font-semibold">Reports</p>
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-white font-sans font-black"
              style={{ letterSpacing: '-0.03em', fontSize: 'clamp(1.75rem, 4vw, 2.5rem)', lineHeight: 1 }}>
              Sales Report
            </h1>
            {report && <p className="font-sans text-sm text-blue-200 mt-2">{periodLabel()}</p>}
          </div>
          {report && (
            <div className="flex gap-2 flex-wrap print:hidden">
              <button onClick={handlePrint}
                className="group relative overflow-hidden border border-white/30 text-white font-sans text-xs tracking-widest uppercase font-bold inline-flex items-center px-4 py-2.5"
                style={{ clipPath: 'polygon(0 0, calc(100% - 8px) 0, 100% 8px, 100% 100%, 0 100%)' }}>
                <div className="absolute inset-0 bg-white/20 translate-x-full group-hover:translate-x-0 transition-transform duration-300 ease-out" />
                <span className="relative">Print</span>
              </button>
              <button onClick={handleDownloadPDF} disabled={pdfLoading}
                className="group relative overflow-hidden border border-white/30 text-white font-sans text-xs tracking-widest uppercase font-bold inline-flex items-center px-4 py-2.5 disabled:opacity-60"
                style={{ clipPath: 'polygon(0 0, calc(100% - 8px) 0, 100% 8px, 100% 100%, 0 100%)' }}>
                <div className="absolute inset-0 bg-white/20 translate-x-full group-hover:translate-x-0 transition-transform duration-300 ease-out" />
                <span className="relative">{pdfLoading ? 'Generating...' : 'PDF'}</span>
              </button>
              <button onClick={handleExportCSV}
                className="group relative overflow-hidden border border-white/30 text-white font-sans text-xs tracking-widest uppercase font-bold inline-flex items-center px-4 py-2.5"
                style={{ clipPath: 'polygon(0 0, calc(100% - 8px) 0, 100% 8px, 100% 100%, 0 100%)' }}>
                <div className="absolute inset-0 bg-white/20 translate-x-full group-hover:translate-x-0 transition-transform duration-300 ease-out" />
                <span className="relative">CSV</span>
              </button>
              <button onClick={handleExportExcel} disabled={excelLoading}
                className="group relative overflow-hidden border border-white/30 text-white font-sans text-xs tracking-widest uppercase font-bold inline-flex items-center px-4 py-2.5 disabled:opacity-60"
                style={{ clipPath: 'polygon(0 0, calc(100% - 8px) 0, 100% 8px, 100% 100%, 0 100%)' }}>
                <div className="absolute inset-0 bg-white/20 translate-x-full group-hover:translate-x-0 transition-transform duration-300 ease-out" />
                <span className="relative">{excelLoading ? 'Generating...' : 'Excel'}</span>
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="px-10 py-10 max-w-7xl mx-auto space-y-10">

        {/* Filter panel */}
        <div className="print:hidden">
          <SectionLabel>Filter Period</SectionLabel>
          <Divider />
          <div className="flex flex-wrap items-end gap-4">
            <div className="flex gap-px bg-blue-100">
              {FILTER_OPTIONS.map(f => (
                <button key={f} onClick={() => setPreset(f)}
                  className={`font-sans text-xs uppercase tracking-[0.2em] font-bold px-5 py-2.5 transition-colors capitalize ${
                    preset === f ? 'bg-blue-600 text-white' : 'bg-white text-neutral-400 hover:text-blue-600'
                  }`}>
                  {f === 'today' ? 'Today' : f === 'week' ? 'This Week' : f === 'month' ? 'This Month' : 'Custom'}
                </button>
              ))}
            </div>

            {preset === 'custom' && (
              <>
                <div><SectionLabel>From</SectionLabel><input type="date" value={from} max={to} onChange={e => setFrom(e.target.value)} className={inputClass} /></div>
                <div><SectionLabel>To</SectionLabel><input type="date" value={to} min={from} onChange={e => setTo(e.target.value)} className={inputClass} /></div>
              </>
            )}

            <button onClick={fetchReport} disabled={loading}
              className="group relative overflow-hidden bg-blue-600 text-white font-sans text-xs tracking-widest uppercase font-bold inline-flex items-center px-7 py-2.5 disabled:opacity-50"
              style={{ clipPath: 'polygon(0 0, calc(100% - 10px) 0, 100% 10px, 100% 100%, 0 100%)' }}>
              <div className="absolute inset-0 bg-blue-800 translate-x-full group-hover:translate-x-0 transition-transform duration-300 ease-out" />
              <span className="relative">{loading ? 'Loading...' : 'Generate Report'}</span>
            </button>
          </div>
        </div>

        {/* Empty state */}
        {!report && !loading && (
          <div className="border border-blue-100 bg-white flex flex-col items-center justify-center py-24 gap-4">
            <svg className="w-10 h-10 text-blue-200" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414A1 1 0 0119 9.414V19a2 2 0 01-2 2z" />
            </svg>
            <p className="font-sans text-xs uppercase tracking-[0.3em] text-neutral-300 font-semibold">
              Select a period and generate a report
            </p>
          </div>
        )}

        {/* Report output */}
        {report && (
          <div ref={reportRef} className="space-y-10">

            {/* Summary cards */}
            {totals && (
              <div>
                <SectionLabel>Summary</SectionLabel>
                <Divider />
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <StatCard label="Gross Sales"    value={peso(totals.gross)}      sub={`${totals.count} appointment${totals.count !== 1 ? 's' : ''}`} />
                  <StatCard label="After Discount" value={peso(totals.discounted)} sub={`Discount: ${peso(totals.discount)}`} />
                  <StatCard label="VAT Collected"  value={peso(totals.vat)}        sub="Post-discount VAT" />
                  <StatCard label="Net Revenue"    value={peso(totals.final)}      sub="Charged to customers" />
                </div>
              </div>
            )}

            {/* Highlights */}
            {highlights && (highlights.bestBranch || highlights.bestService || highlights.bestPromo || highlights.bestPeriod) && (
              <div>
                <SectionLabel>Highlights</SectionLabel>
                <Divider />
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {highlights.bestBranch && (
                    <HighlightCard
                      badge="Best Branch"
                      badgeColor="bg-amber-50 text-amber-600 border border-amber-200"
                      title="Highest Revenue Branch"
                      value={highlights.bestBranch.branchData?.name || highlights.bestBranch.id}
                      sub={`${peso(highlights.bestBranch.finalAmount)} · ${highlights.bestBranch.count} appointments`}
                      accent="border-amber-200"
                    />
                  )}
                  {highlights.worstBranch && (
                    <HighlightCard
                      badge="Needs Attention"
                      badgeColor="bg-red-50 text-red-500 border border-red-200"
                      title="Lowest Revenue Branch"
                      value={highlights.worstBranch.branchData?.name || highlights.worstBranch.id}
                      sub={`${peso(highlights.worstBranch.finalAmount)} · ${highlights.worstBranch.count} appointments`}
                      accent="border-red-200"
                    />
                  )}
                  {highlights.bestService && (
                    <HighlightCard
                      badge="Top Service"
                      badgeColor="bg-blue-50 text-blue-600 border border-blue-200"
                      title="Highest Revenue Service"
                      value={highlights.bestService.name}
                      sub={`${peso(highlights.bestService.revenue)} · booked ${highlights.bestService.count}×`}
                      accent="border-blue-200"
                    />
                  )}
                  {highlights.bestPromo && (
                    <HighlightCard
                      icon="🎯"
                      badge="Top Promo"
                      badgeColor="bg-green-50 text-green-600 border border-green-200"
                      title="Most Used Promo Code"
                      value={highlights.bestPromo.id}
                      sub={`Used ${highlights.bestPromo.timesUsed}× · ${peso(highlights.bestPromo.totalDiscount)} total discount`}
                      accent="border-green-200"
                    />
                  )}
                  {highlights.bestPeriod && (
                    <HighlightCard
                      badge="Best Period"
                      badgeColor="bg-indigo-50 text-indigo-600 border border-indigo-200"
                      title="Highest Revenue Period"
                      value={highlights.bestPeriodLabel}
                      sub={`${peso(highlights.bestPeriod.finalAmount)} · ${highlights.bestPeriod.count} orders`}
                      accent="border-indigo-200"
                    />
                  )}
                </div>
              </div>
            )}

            {/* Per Branch — admin only */}
            {isAdmin && report.perBranch?.length > 0 && (
              <div>
                <SectionLabel>Per Branch Breakdown</SectionLabel>
                <Divider />
                <div className="bg-white border border-blue-100 divide-y divide-blue-50">
                  <div className="grid grid-cols-5 px-7 py-3 bg-blue-50">
                    {['Branch', 'Appointments', 'Gross', 'VAT', 'Final'].map((h, i) => (
                      <p key={h} className={`font-sans text-[10px] uppercase tracking-[0.3em] text-blue-400 font-bold ${i > 0 ? 'text-right' : ''}`}>{h}</p>
                    ))}
                  </div>
                  {report.perBranch.map((r, i) => (
                    <div key={i} className={`grid grid-cols-5 items-center px-7 py-4 hover:bg-blue-50 transition-colors ${highlights?.bestBranch?.id === r.id ? 'bg-amber-50/50' : ''}`}>
                      <p className="font-sans text-sm font-semibold text-neutral-800 flex items-center gap-2">
                        {r.branchData?.name || r.id}
                      </p>
                      <p className="font-sans text-sm font-semibold text-neutral-500 text-right">{r.count}</p>
                      <p className="font-sans text-sm font-semibold text-neutral-500 text-right">{peso(r.grossTotal)}</p>
                      <p className="font-sans text-sm font-semibold text-neutral-500 text-right">{peso(r.vatAmount)}</p>
                      <p className="font-sans text-sm font-black text-blue-900 text-right">{peso(r.finalAmount)}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Per Service */}
            {report.perService?.length > 0 && (
              <div>
                <SectionLabel>Per Service Breakdown</SectionLabel>
                <Divider />
                <div className="bg-white border border-blue-100 divide-y divide-blue-50">
                  <div className="grid grid-cols-4 px-7 py-3 bg-blue-50">
                    {['Service', 'Times Booked', 'Unit Price', 'Revenue'].map((h, i) => (
                      <p key={h} className={`font-sans text-[10px] uppercase tracking-[0.3em] text-blue-400 font-bold ${i > 0 ? 'text-right' : ''}`}>{h}</p>
                    ))}
                  </div>
                  {report.perService.map((r, i) => (
                    <div key={i} className={`grid grid-cols-4 items-center px-7 py-4 hover:bg-blue-50 transition-colors ${highlights?.bestService?.name === r.name ? 'bg-blue-50/60' : ''}`}>
                      <p className="font-sans text-sm font-semibold text-neutral-800 flex items-center gap-2">
                        {r.name}
                      </p>
                      <p className="font-sans text-sm font-semibold text-neutral-500 text-right">{r.count}</p>
                      <p className="font-sans text-sm font-semibold text-neutral-500 text-right">{peso(r.price)}</p>
                      <p className="font-sans text-sm font-black text-blue-900 text-right">{peso(r.revenue)}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* KG Revenue */}
            {report.kgRevenue && (
              <div>
                <SectionLabel>KG Rate Revenue</SectionLabel>
                <Divider />
                <div className="grid grid-cols-3 gap-3">
                  {[
                    { label: 'Total KG Revenue',              value: peso(report.kgRevenue.totalKgRevenue) },
                    { label: 'Total KG Processed',            value: (report.kgRevenue.totalKg ?? '—') + ' kg' },
                    { label: 'Avg KG Charge / Appointment',   value: peso(report.kgRevenue.avgKgPrice) },
                  ].map(({ label, value }) => (
                    <div key={label} className="px-7 py-6"
                      style={{ background: 'radial-gradient(ellipse at top right, rgba(255,255,255,0.10) 0%, transparent 60%), #2563eb' }}>
                      <p className="uppercase tracking-[0.35em] text-[10px] text-blue-200 font-sans font-semibold mb-2">{label}</p>
                      <p className="font-sans font-black text-white text-2xl" style={{ letterSpacing: '-0.03em' }}>{value}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Promo Codes */}
            {report.promos?.length > 0 && (
              <div>
                <SectionLabel>Promo Code Usage</SectionLabel>
                <Divider />
                <div className="bg-white border border-blue-100 divide-y divide-blue-50">
                  <div className="grid grid-cols-5 px-7 py-3 bg-blue-50">
                    {['Code', 'Type', 'Times Used', 'Total Discount', 'Total Final'].map((h, i) => (
                      <p key={h} className={`font-sans text-[10px] uppercase tracking-[0.3em] text-blue-400 font-bold ${i > 0 ? 'text-right' : ''}`}>{h}</p>
                    ))}
                  </div>
                  {report.promos.map((r, i) => (
                    <div key={i} className={`grid grid-cols-5 items-center px-7 py-4 hover:bg-blue-50 transition-colors ${highlights?.bestPromo?.id === r.id ? 'bg-green-50/40' : ''}`}>
                      <span className="font-sans text-xs font-black text-blue-700 uppercase tracking-[0.15em] bg-blue-50 border border-blue-100 px-2 py-0.5 inline-flex items-center gap-1.5 w-fit">
                        {highlights?.bestPromo?.id === r.id && <span className="text-green-500">🎯</span>}
                        {r.id}
                      </span>
                      <div className="text-right">
                        <span className={`inline-block border px-2 py-0.5 uppercase tracking-[0.2em] text-[10px] font-sans font-bold ${
                          r.discountType === 'percent'
                            ? 'border-blue-200 bg-blue-50 text-blue-600'
                            : 'border-green-200 bg-green-50 text-green-600'
                        }`}>
                          {r.discountType === 'percent' ? `${r.discountValue}%` : peso(r.discountValue)} off
                        </span>
                      </div>
                      <p className="font-sans text-sm font-semibold text-neutral-500 text-right">{r.timesUsed}</p>
                      <p className="font-sans text-sm font-semibold text-red-400 text-right">{peso(r.totalDiscount)}</p>
                      <p className="font-sans text-sm font-black text-blue-900 text-right">{peso(r.totalFinal)}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Period Summary */}
            {report.summary?.length > 0 && (
              <div>
                <SectionLabel>Period Summary</SectionLabel>
                <Divider />
                <div className="bg-white border border-blue-100 divide-y divide-blue-50">
                  <div className="grid grid-cols-6 px-7 py-3 bg-blue-50">
                    {['Period', 'Orders', 'Gross', 'Discount', 'VAT', 'Final'].map((h, i) => (
                      <p key={h} className={`font-sans text-[10px] uppercase tracking-[0.3em] text-blue-400 font-bold ${i > 0 ? 'text-right' : ''}`}>{h}</p>
                    ))}
                  </div>
                  {report.summary.map((r, i) => {
                    const lbl = buildPeriodLabel(r)
                    const isBest = highlights?.bestPeriodLabel === lbl
                    return (
                      <div key={i} className={`grid grid-cols-6 items-center px-7 py-4 hover:bg-blue-50 transition-colors ${isBest ? 'bg-indigo-50/40' : ''}`}>
                        <p className="font-sans text-xs font-semibold text-neutral-600 flex items-center gap-1.5">
                          {lbl}
                        </p>
                        <p className="font-sans text-sm font-semibold text-neutral-500 text-right">{r.count}</p>
                        <p className="font-sans text-sm font-semibold text-neutral-500 text-right">{peso(r.grossTotal)}</p>
                        <p className="font-sans text-sm font-semibold text-red-400 text-right">{peso(r.totalDiscount)}</p>
                        <p className="font-sans text-sm font-semibold text-amber-500 text-right">{peso(r.vatAmount)}</p>
                        <p className="font-sans text-sm font-black text-blue-900 text-right">{peso(r.finalAmount)}</p>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

          </div>
        )}

      </div>
    </div>
  )
}

export default SalesReport