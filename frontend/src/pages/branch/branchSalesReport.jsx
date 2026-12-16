import { useContext, useState, useRef } from 'react'
import { BranchesContext } from '../../context/BranchesContext'
import axios from 'axios'
import { toast } from 'react-toastify'
import jsPDF from 'jspdf'
import { BRAND_NAME } from '../../brand'
import autoTable from 'jspdf-autotable'
import ExcelJS from 'exceljs'

const BRAND      = BRAND_NAME
const authHeader = (token) => ({ Authorization: `Bearer ${token}` })

const fmt = (n) =>
  Number(n || 0).toLocaleString('en-PH', { style: 'currency', currency: 'PHP' })

const normaliseReport = (raw, filterLabel) => {
  const buckets = Array.isArray(raw.summary) ? raw.summary : []
  const summary = buckets.reduce(
    (acc, b) => ({
      grossRevenue:  acc.grossRevenue  + (b.grossTotal      || 0),
      afterDiscount: acc.afterDiscount + (b.discountedTotal || 0),
      vatCollected:  acc.vatCollected  + (b.vatAmount       || 0),
      netRevenue:    acc.netRevenue    + (b.finalAmount      || 0),
      totalDiscount: acc.totalDiscount + (b.totalDiscount   || 0),
      totalCount:    acc.totalCount    + (b.count           || 0),
    }),
    { grossRevenue: 0, afterDiscount: 0, vatCollected: 0, netRevenue: 0, totalDiscount: 0, totalCount: 0 }
  )
  const kgRevenue  = raw.kgRevenue?.totalKgRevenue ?? 0
  const totalKg    = raw.kgRevenue?.totalKg        ?? 0
  const perService = (raw.perService || []).map(r => ({ name: r.name || '—', count: r.count, revenue: r.revenue || 0 }))
  const promos     = (raw.promos    || []).map(r => ({ code: r.id, uses: r.timesUsed, totalDiscount: r.totalDiscount }))
  return { summary, kgRevenue, totalKg, perService, promos, filterLabel }
}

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

const FILTER_OPTIONS = ['today', 'week', 'month', 'custom']

const BranchSalesReport = () => {
  const { bToken, backendUrl } = useContext(BranchesContext)

  const [filter,        setFilter]        = useState('today')
  const [from,          setFrom]          = useState('')
  const [to,            setTo]            = useState('')
  const [report,        setReport]        = useState(null)
  const [loading,       setLoading]       = useState(false)
  const [pdfLoading,    setPdfLoading]    = useState(false)
  const [excelLoading,  setExcelLoading]  = useState(false)

  const printRef = useRef()

  const buildParams = () => {
    const toISO = (d) => d.toISOString().slice(0, 10)
    const now   = new Date()
    if (filter === 'custom') {
      if (!from || !to) { toast.error('Select both From and To dates'); return null }
      return { from, to }
    }
    if (filter === 'today')  { const d = toISO(now); return { preset: 'today', from: d, to: d } }
    if (filter === 'week')   { const day = now.getDay(); const start = new Date(now); start.setDate(now.getDate() - day + (day === 0 ? -6 : 1)); return { preset: 'week', from: toISO(start), to: toISO(now) } }
    if (filter === 'month')  { const start = new Date(now.getFullYear(), now.getMonth(), 1); return { preset: 'month', from: toISO(start), to: toISO(now) } }
    return null
  }

  const fetchReport = async () => {
    const params = buildParams()
    if (!params) return
    setLoading(true)
    try {
      const { data } = await axios.get(`${backendUrl}/api/sales/report`, { headers: authHeader(bToken), params })
      if (data.success) setReport(normaliseReport(data.data, filter))
      else toast.error(data.message)
    } catch (err) {
      toast.error(err.response?.data?.message || err.message)
    } finally {
      setLoading(false)
    }
  }

  // ─── PRINT (dedicated print window) ──────────────────────────────────────
  const handlePrint = () => {
    if (!report) return
    try {
      const printWindow = window.open('', '_blank', 'width=900,height=750')
      if (!printWindow) {
        toast.error('Please allow pop-ups to print the report')
        return
      }

      const { summary: s, kgRevenue, perService, promos, filterLabel } = report
      const genDate = new Date().toLocaleString('en-PH')

      const periodLabel = (() => {
        if (filterLabel === 'today') return 'Today'
        if (filterLabel === 'week')  return 'This Week'
        if (filterLabel === 'month') return 'This Month'
        return `${from} → ${to}`
      })()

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

      const summaryRows = [
        ['Gross Revenue',  fmt(s.grossRevenue)],
        ['After Discount', fmt(s.afterDiscount)],
        ['VAT Collected',  fmt(s.vatCollected)],
        ['Net Revenue',    fmt(s.netRevenue)],
        ['Total Discounts', fmt(s.totalDiscount)],
        ['Total Appointments', String(s.totalCount ?? 0)],
      ]

      const perServiceRows = perService.map(r => [r.name, r.count, fmt(r.revenue)])
      const promoRows      = promos.map(r => [r.code, r.uses, fmt(r.totalDiscount)])

      const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${BRAND} — Sales Report</title>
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
      grid-template-columns: repeat(4, 1fr);
      gap: 8px;
      margin-bottom: 8px;
    }
    .grid-3 {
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
  <h1>${BRAND} — Sales Report</h1>
  <p class="sub">Period: ${periodLabel} · Generated: ${genDate}</p>

  <h2>Summary</h2>
  <div class="grid">
    ${summaryRows.slice(0, 4).map(([l, v]) => `
      <div class="card">
        <div class="label">${l}</div>
        <div class="value">${v}</div>
      </div>`).join('')}
  </div>

  <h2>Period Breakdown</h2>
  <div class="grid-3">
    <div class="card">
      <div class="label">Total Appointments</div>
      <div class="value">${s.totalCount ?? 0}</div>
    </div>
    <div class="card">
      <div class="label">Total Discounts</div>
      <div class="value">${fmt(s.totalDiscount)}</div>
    </div>
    <div class="card">
      <div class="label">KG Revenue</div>
      <div class="value">${fmt(kgRevenue)}</div>
    </div>
  </div>

  ${perServiceRows.length ? `
    <h2>Revenue by Service</h2>
    ${table(['Service', 'Bookings', 'Revenue'], perServiceRows, 1)}
  ` : ''}

  ${promoRows.length ? `
    <h2>Promo Code Usage</h2>
    ${table(['Code', 'Uses', 'Discount Given'], promoRows, 1)}
  ` : ''}

  <div class="footer">
    ${BRAND} · Confidential · This is a system-generated report.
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
      console.error('[BranchSalesReport] Print error:', err)
      toast.error('Print failed')
    }
  }

  // ─── PDF EXPORT ──────────────────────────────────────────────────────────
  const handlePDF = () => {
    if (!report) return
    setPdfLoading(true)
    try {
      const { summary: s, kgRevenue, perService, promos, filterLabel } = report
      const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' })

      const BLUE = [37, 99, 235]
      const DARK = [30, 30, 50]
      const GRAY = [120, 120, 140]
      const WHITE = [255, 255, 255]

      // Header banner
      doc.setFillColor(...BLUE)
      doc.rect(0, 0, doc.internal.pageSize.getWidth(), 40, 'F')
      doc.setFont('helvetica', 'bold')
      doc.setFontSize(14)
      doc.setTextColor(...WHITE)
      doc.text(BRAND, 40, 25)

      doc.setFontSize(16)
      doc.setTextColor(...DARK)
      doc.text('Sales Report', 40, 70)

      doc.setFont('helvetica', 'normal')
      doc.setFontSize(9)
      doc.setTextColor(...GRAY)
      doc.text(`Period: ${filterLabel}`, 40, 86)
      doc.text(`Generated: ${new Date().toLocaleString('en-PH')}`, 40, 100)

      // Summary
      autoTable(doc, {
        startY: 116,
        head: [['Gross Revenue', 'After Discount', 'VAT Collected', 'Net Revenue']],
        body: [[fmt(s.grossRevenue), fmt(s.afterDiscount), fmt(s.vatCollected), fmt(s.netRevenue)]],
        headStyles: { fillColor: BLUE, fontSize: 9, textColor: WHITE },
        bodyStyles: { fontSize: 9, textColor: DARK },
        margin: { left: 40, right: 40 },
      })

      let y = doc.lastAutoTable.finalY + 12

      // Period breakdown
      autoTable(doc, {
        startY: y,
        head: [['Total Appointments', 'Total Discounts', 'KG Revenue']],
        body: [[String(s.totalCount ?? 0), fmt(s.totalDiscount), fmt(kgRevenue)]],
        headStyles: { fillColor: BLUE, fontSize: 9, textColor: WHITE },
        bodyStyles: { fontSize: 9, textColor: DARK },
        margin: { left: 40, right: 40 },
      })
      y = doc.lastAutoTable.finalY + 18

      // Per service
      if (perService.length) {
        autoTable(doc, {
          startY: y,
          head: [['Service', 'Bookings', 'Revenue']],
          body: perService.map(r => [r.name, r.count, fmt(r.revenue)]),
          headStyles: { fillColor: BLUE, fontSize: 9, textColor: WHITE },
          bodyStyles: { fontSize: 9, textColor: DARK },
          alternateRowStyles: { fillColor: [248, 248, 255] },
          margin: { left: 40, right: 40 },
        })
        y = doc.lastAutoTable.finalY + 18
      }

      // Promos
      if (promos.length) {
        autoTable(doc, {
          startY: y,
          head: [['Promo Code', 'Uses', 'Discount Given']],
          body: promos.map(r => [r.code, r.uses, fmt(r.totalDiscount)]),
          headStyles: { fillColor: BLUE, fontSize: 9, textColor: WHITE },
          bodyStyles: { fontSize: 9, textColor: DARK },
          alternateRowStyles: { fillColor: [248, 248, 255] },
          margin: { left: 40, right: 40 },
        })
      }

      doc.save(`SalesReport-${filter}-${Date.now()}.pdf`)
      toast.success('PDF downloaded')
    } catch (err) {
      console.error('[BranchSalesReport] PDF error:', err)
      toast.error('PDF generation failed')
    } finally {
      setPdfLoading(false)
    }
  }

  // ─── CSV EXPORT ──────────────────────────────────────────────────────────
  const handleCSV = () => {
    if (!report) return
    try {
      const { summary: s, kgRevenue, perService, promos, filterLabel } = report
      const escape = (v) => {
        const str = String(v ?? '')
        return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str
      }
      const rows = [
        [`${BRAND} – SALES REPORT`], [`Period: ${filterLabel}`], [],
        ['=== SUMMARY ==='],
        ['Gross Revenue', fmt(s.grossRevenue)], ['After Discount', fmt(s.afterDiscount)],
        ['VAT Collected', fmt(s.vatCollected)], ['Net Revenue', fmt(s.netRevenue)],
        ['Total Discounts', fmt(s.totalDiscount)], ['Total Appointments', s.totalCount], [],
        ['=== PER SERVICE ==='], ['Service', 'Bookings', 'Revenue'],
        ...perService.map(r => [r.name, r.count, fmt(r.revenue)]), [],
        ['=== KG REVENUE ==='], ['KG Revenue', fmt(kgRevenue)], [],
        ['=== PROMO CODES ==='], ['Code', 'Uses', 'Discount Given'],
        ...promos.map(r => [r.code, r.uses, fmt(r.totalDiscount)]),
      ]
      const csv = rows.map(r => r.map(escape).join(',')).join('\n')
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url; a.download = `SalesReport-${filter}.csv`
      document.body.appendChild(a); a.click(); document.body.removeChild(a)
      URL.revokeObjectURL(url)
      toast.success('CSV downloaded')
    } catch (err) {
      console.error('[BranchSalesReport] CSV error:', err)
      toast.error('CSV generation failed')
    }
  }

  // ─── EXCEL EXPORT ────────────────────────────────────────────────────────
  const handleExcel = async () => {
    if (!report) return
    setExcelLoading(true)
    try {
      const { summary: s, kgRevenue, perService, promos, filterLabel } = report
      const wb = new ExcelJS.Workbook()
      wb.creator = BRAND
      wb.created = new Date()

      const hStyle = {
        font: { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 },
        fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2563EB' } },
        alignment: { horizontal: 'center', vertical: 'middle' },
        border: {
          top: { style: 'thin', color: { argb: 'FFFFFFFF' } },
          bottom: { style: 'thin', color: { argb: 'FFFFFFFF' } },
          left: { style: 'thin', color: { argb: 'FFFFFFFF' } },
          right: { style: 'thin', color: { argb: 'FFFFFFFF' } },
        },
      }
      const titleStyle = { font: { bold: true, size: 14, color: { argb: 'FF2563EB' } } }
      const subStyle   = { font: { size: 9, italic: true, color: { argb: 'FF787890' } } }

      const addTitle = (ws, span) => {
        ws.mergeCells('A1', String.fromCharCode(64 + span) + '1')
        const tc = ws.getCell('A1')
        tc.value = BRAND
        tc.style = titleStyle
        tc.alignment = { horizontal: 'center', vertical: 'middle' }
        ws.getRow(1).height = 26

        ws.mergeCells('A2', String.fromCharCode(64 + span) + '2')
        const sc = ws.getCell('A2')
        sc.value = `Period: ${filterLabel}  •  Generated: ${new Date().toLocaleString('en-PH')}`
        sc.style = subStyle
        sc.alignment = { horizontal: 'center' }
        ws.getRow(2).height = 16

        ws.addRow([])
      }

      // Summary sheet
      const ws1 = wb.addWorksheet('Summary')
      addTitle(ws1, 2)
      const h1 = ws1.addRow(['Metric', 'Amount'])
      h1.eachCell(c => { c.style = hStyle })
      h1.height = 20
      ws1.columns = [{ width: 26 }, { width: 22 }]
      ;[
        ['Gross Revenue', fmt(s.grossRevenue)],
        ['After Discount', fmt(s.afterDiscount)],
        ['VAT Collected', fmt(s.vatCollected)],
        ['Net Revenue', fmt(s.netRevenue)],
        ['Total Discounts', fmt(s.totalDiscount)],
        ['Total Appointments', s.totalCount ?? 0],
      ].forEach((r, i) => {
        const row = ws1.addRow(r)
        row.eachCell(cell => {
          cell.font = { size: 10, color: { argb: 'FF1E1E32' } }
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: i % 2 === 1 ? 'FFDBEAFE' : 'FFFFFFFF' } }
          cell.alignment = { horizontal: typeof cell.value === 'number' ? 'right' : 'left', vertical: 'middle' }
          cell.border = { bottom: { style: 'hair', color: { argb: 'FFD0D0E8' } } }
        })
        row.height = 18
      })

      // Per Service sheet
      if (perService.length) {
        const ws2 = wb.addWorksheet('Per Service')
        addTitle(ws2, 3)
        const h2 = ws2.addRow(['Service', 'Bookings', 'Revenue'])
        h2.eachCell(c => { c.style = hStyle }); h2.height = 20
        ws2.columns = [{ width: 32 }, { width: 14 }, { width: 18 }]
        perService.forEach((r, i) => {
          const row = ws2.addRow([r.name, r.count, fmt(r.revenue)])
          row.eachCell(cell => {
            cell.font = { size: 10, color: { argb: 'FF1E1E32' } }
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: i % 2 === 1 ? 'FFDBEAFE' : 'FFFFFFFF' } }
            cell.alignment = { horizontal: typeof cell.value === 'number' ? 'right' : 'left', vertical: 'middle' }
            cell.border = { bottom: { style: 'hair', color: { argb: 'FFD0D0E8' } } }
          })
          row.height = 18
        })
      }

      // KG Revenue sheet
      const ws3 = wb.addWorksheet('KG Revenue')
      addTitle(ws3, 2)
      const h3 = ws3.addRow(['Category', 'Revenue'])
      h3.eachCell(c => { c.style = hStyle }); h3.height = 20
      ws3.columns = [{ width: 22 }, { width: 20 }]
      const kgRow = ws3.addRow(['KG Revenue', fmt(kgRevenue)])
      kgRow.eachCell(cell => {
        cell.font = { size: 10, color: { argb: 'FF1E1E32' } }
        cell.alignment = { horizontal: typeof cell.value === 'number' ? 'right' : 'left', vertical: 'middle' }
        cell.border = { bottom: { style: 'hair', color: { argb: 'FFD0D0E8' } } }
      })

      // Promo Codes sheet
      if (promos.length) {
        const ws4 = wb.addWorksheet('Promo Codes')
        addTitle(ws4, 3)
        const h4 = ws4.addRow(['Code', 'Uses', 'Discount Given'])
        h4.eachCell(c => { c.style = hStyle }); h4.height = 20
        ws4.columns = [{ width: 24 }, { width: 12 }, { width: 20 }]
        promos.forEach((r, i) => {
          const row = ws4.addRow([r.code, r.uses, fmt(r.totalDiscount)])
          row.eachCell(cell => {
            cell.font = { size: 10, color: { argb: 'FF1E1E32' } }
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: i % 2 === 1 ? 'FFDBEAFE' : 'FFFFFFFF' } }
            cell.alignment = { horizontal: typeof cell.value === 'number' ? 'right' : 'left', vertical: 'middle' }
            cell.border = { bottom: { style: 'hair', color: { argb: 'FFD0D0E8' } } }
          })
          row.height = 18
        })
      }

      const buf  = await wb.xlsx.writeBuffer()
      const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
      const url  = URL.createObjectURL(blob)
      const a    = document.createElement('a')
      a.href = url; a.download = `SalesReport-${filter}.xlsx`
      document.body.appendChild(a); a.click(); document.body.removeChild(a)
      URL.revokeObjectURL(url)
      toast.success('Excel downloaded')
    } catch (err) {
      console.error('[BranchSalesReport] Excel error:', err)
      toast.error('Excel generation failed')
    } finally {
      setExcelLoading(false)
    }
  }

  const s          = report?.summary    || {}
  const perService = report?.perService || []
  const promos     = report?.promos     || []
  const kgRevenue  = report?.kgRevenue  ?? 0

  const inputClass = "px-4 py-2.5 border border-blue-100 font-sans text-sm text-neutral-700 focus:outline-none focus:border-blue-400 transition-colors bg-white"

  return (
    <div style={{ fontFamily: "'Georgia', serif" }} className="min-h-screen bg-neutral-50">

      {/* Page header */}
      <div className="px-10 pt-10 pb-12"
        style={{ background: 'radial-gradient(ellipse at top right, rgba(255,255,255,0.12) 0%, transparent 60%), #2563eb' }}>
        <p className="uppercase tracking-[0.35em] text-[10px] text-blue-200 font-sans mb-3 font-semibold">Branch Portal</p>
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-white font-sans font-black"
              style={{ letterSpacing: '-0.03em', fontSize: 'clamp(1.75rem, 4vw, 2.5rem)', lineHeight: 1 }}>
              Sales Report
            </h1>
            <p className="font-sans text-sm text-blue-200 mt-2">Revenue overview for your branch</p>
          </div>
          {report && (
            <div className="flex gap-2 flex-wrap print:hidden">
              <button onClick={handlePrint}
                className="group relative overflow-hidden border border-white/30 text-white font-sans text-xs tracking-widest uppercase font-bold inline-flex items-center px-4 py-2.5"
                style={{ clipPath: 'polygon(0 0, calc(100% - 8px) 0, 100% 8px, 100% 100%, 0 100%)' }}>
                <div className="absolute inset-0 bg-white/20 translate-x-full group-hover:translate-x-0 transition-transform duration-300 ease-out" />
                <span className="relative">Print</span>
              </button>
              <button onClick={handlePDF} disabled={pdfLoading}
                className="group relative overflow-hidden border border-white/30 text-white font-sans text-xs tracking-widest uppercase font-bold inline-flex items-center px-4 py-2.5 disabled:opacity-60"
                style={{ clipPath: 'polygon(0 0, calc(100% - 8px) 0, 100% 8px, 100% 100%, 0 100%)' }}>
                <div className="absolute inset-0 bg-white/20 translate-x-full group-hover:translate-x-0 transition-transform duration-300 ease-out" />
                <span className="relative">{pdfLoading ? 'Generating...' : 'PDF'}</span>
              </button>
              <button onClick={handleCSV}
                className="group relative overflow-hidden border border-white/30 text-white font-sans text-xs tracking-widest uppercase font-bold inline-flex items-center px-4 py-2.5"
                style={{ clipPath: 'polygon(0 0, calc(100% - 8px) 0, 100% 8px, 100% 100%, 0 100%)' }}>
                <div className="absolute inset-0 bg-white/20 translate-x-full group-hover:translate-x-0 transition-transform duration-300 ease-out" />
                <span className="relative">CSV</span>
              </button>
              <button onClick={handleExcel} disabled={excelLoading}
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
                <button key={f} onClick={() => setFilter(f)}
                  className={`font-sans text-xs uppercase tracking-[0.2em] font-bold px-5 py-2.5 transition-colors capitalize ${
                    filter === f ? 'bg-blue-600 text-white' : 'bg-white text-neutral-400 hover:text-blue-600'
                  }`}>
                  {f}
                </button>
              ))}
            </div>
            {filter === 'custom' && (
              <>
                <div><SectionLabel>From</SectionLabel><input type="date" value={from} onChange={e => setFrom(e.target.value)} className={inputClass} /></div>
                <div><SectionLabel>To</SectionLabel><input type="date" value={to} onChange={e => setTo(e.target.value)} className={inputClass} /></div>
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
          <div ref={printRef} className="space-y-10">

            {/* Summary cards */}
            <div>
              <SectionLabel>Summary</SectionLabel>
              <Divider />
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <StatCard label="Gross Revenue"  value={fmt(s.grossRevenue)} />
                <StatCard label="After Discount" value={fmt(s.afterDiscount)} />
                <StatCard label="VAT Collected"  value={fmt(s.vatCollected)} />
                <StatCard label="Net Revenue"    value={fmt(s.netRevenue)} />
              </div>
            </div>

            {/* Period breakdown */}
            <div>
              <SectionLabel>Period Breakdown</SectionLabel>
              <Divider />
              <div className="grid grid-cols-3 gap-3">
                {[
                  { label: 'Total Appointments', value: s.totalCount ?? 0 },
                  { label: 'Total Discounts',    value: fmt(s.totalDiscount) },
                  { label: 'KG Revenue',         value: fmt(kgRevenue) },
                ].map(({ label, value }) => (
                  <div key={label} className="px-7 py-6"
                    style={{ background: 'radial-gradient(ellipse at top right, rgba(255,255,255,0.10) 0%, transparent 60%), #2563eb' }}>
                    <p className="uppercase tracking-[0.35em] text-[10px] text-blue-200 font-sans font-semibold mb-2">{label}</p>
                    <p className="font-sans font-black text-white text-2xl" style={{ letterSpacing: '-0.03em' }}>{value}</p>
                  </div>
                ))}
              </div>
            </div>

            {/* Per Service */}
            {perService.length > 0 && (
              <div>
                <SectionLabel>Revenue by Service</SectionLabel>
                <Divider />
                <div className="bg-white border border-blue-100 divide-y divide-blue-50">
                  <div className="grid grid-cols-3 px-7 py-3 bg-blue-50">
                    {['Service', 'Bookings', 'Revenue'].map((h, i) => (
                      <p key={h} className={`font-sans text-[10px] uppercase tracking-[0.3em] text-blue-400 font-bold ${i > 0 ? 'text-right' : ''}`}>{h}</p>
                    ))}
                  </div>
                  {perService.map((r, i) => (
                    <div key={i} className="grid grid-cols-3 items-center px-7 py-4 hover:bg-blue-50 transition-colors">
                      <p className="font-sans text-sm font-semibold text-neutral-800">{r.name}</p>
                      <p className="font-sans text-sm font-semibold text-neutral-500 text-right">{r.count}</p>
                      <p className="font-sans text-sm font-black text-blue-900 text-right">{fmt(r.revenue)}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Promo Codes */}
            {promos.length > 0 && (
              <div>
                <SectionLabel>Promo Code Usage</SectionLabel>
                <Divider />
                <div className="bg-white border border-blue-100 divide-y divide-blue-50">
                  <div className="grid grid-cols-3 px-7 py-3 bg-blue-50">
                    {['Code', 'Uses', 'Discount Given'].map((h, i) => (
                      <p key={h} className={`font-sans text-[10px] uppercase tracking-[0.3em] text-blue-400 font-bold ${i > 0 ? 'text-right' : ''}`}>{h}</p>
                    ))}
                  </div>
                  {promos.map((r, i) => (
                    <div key={i} className="grid grid-cols-3 items-center px-7 py-4 hover:bg-blue-50 transition-colors">
                      <span className="font-sans text-xs font-black text-blue-700 uppercase tracking-[0.15em] bg-blue-50 border border-blue-100 px-2 py-0.5 inline-block w-fit">
                        {r.code}
                      </span>
                      <p className="font-sans text-sm font-semibold text-neutral-500 text-right">{r.uses}</p>
                      <p className="font-sans text-sm font-black text-blue-900 text-right">{fmt(r.totalDiscount)}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

          </div>
        )}

      </div>
    </div>
  )
}

export default BranchSalesReport