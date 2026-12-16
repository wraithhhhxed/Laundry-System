import { useEffect, useContext } from 'react'
import { AdminContext } from '../../context/AdminContext'
import {
  AreaChart, Area, BarChart, Bar,
  PieChart, Pie, Cell,
  Tooltip, XAxis, YAxis,
  ResponsiveContainer, Legend,
} from 'recharts'
import jsPDF from 'jspdf'
import autoTable from 'jspdf-autotable'
import * as XLSX from 'xlsx'
import { BRAND_NAME } from '../../brand'

const PRIMARY    = '#2563eb'
const BAR_COLORS = ['#2563eb','#3b82f6','#60a5fa','#93bbfc','#1d4ed8','#1e40af']
const COLORS     = { completed: '#22c55e', pending: '#f59e0b', cancelled: '#ef4444' }

const SectionLabel = ({ children }) => (
  <p className="uppercase tracking-[0.35em] text-[10px] text-blue-400 font-sans mb-2 font-semibold">{children}</p>
)
const Divider = () => <div className="h-px bg-blue-100 mb-6" />

const StatCard = ({ label, value, sub }) => (
  <div
    className="relative overflow-hidden px-8 py-9 flex flex-col gap-3 group"
    style={{
      background: 'radial-gradient(ellipse at top right, rgba(255,255,255,0.14) 0%, transparent 55%), #2563eb',
      clipPath: 'polygon(0 0, calc(100% - 14px) 0, 100% 14px, 100% 100%, 0 100%)',
    }}
  >
    <div className="absolute top-0 right-0 w-16 h-16 opacity-10"
      style={{ background: 'radial-gradient(circle at top right, white, transparent)' }} />
    <div className="absolute bottom-0 left-0 w-24 h-24 opacity-5"
      style={{ background: 'radial-gradient(circle, white, transparent)' }} />

    <div className="flex items-center justify-between">
      <p className="uppercase tracking-[0.35em] text-[9px] text-blue-200 font-sans font-bold">{label}</p>
    </div>
    <p
      className="text-white font-sans font-black leading-none"
      style={{ fontSize: 'clamp(2rem, 4vw, 2.75rem)', letterSpacing: '-0.04em' }}
    >
      {value}
    </p>
    <div className="flex items-center gap-2 mt-1">
      {sub && <p className="font-sans text-[10px] text-blue-200 uppercase tracking-widest font-medium">{sub}</p>}
    </div>
    <div className="absolute bottom-0 left-0 right-0 h-[2px] bg-white/10 group-hover:bg-white/25 transition-all duration-500" />
  </div>
)

const StatusChip = ({ appt }) => {
  if (appt.cancelled)
    return <span className="inline-block border border-red-300 bg-red-50 text-red-500 px-2 py-0.5 uppercase tracking-[0.2em] text-[9px] font-sans font-bold">Cancelled</span>
  if (appt.isCompleted)
    return <span className="inline-block border border-green-300 bg-green-50 text-green-600 px-2 py-0.5 uppercase tracking-[0.2em] text-[9px] font-sans font-bold">Completed</span>
  return <span className="inline-block border border-amber-300 bg-amber-50 text-amber-600 px-2 py-0.5 uppercase tracking-[0.2em] text-[9px] font-sans font-bold">Pending</span>
}

const EarningsTooltip = ({ active, payload, label }) => {
  if (!active || !payload?.length) return null
  return (
    <div className="bg-white border border-blue-200 px-4 py-3 font-sans text-xs shadow-lg"
      style={{ clipPath: 'polygon(0 0, calc(100% - 8px) 0, 100% 8px, 100% 100%, 0 100%)' }}>
      <p className="uppercase tracking-[0.2em] text-blue-400 mb-1 font-semibold text-[10px]">{label}</p>
      <p className="font-black text-blue-900 text-base">₱{payload[0].value.toLocaleString()}</p>
    </div>
  )
}

// Service name shortener
const shortenServiceName = (name) => {
  if (!name) return 'Unknown'

  const shortMap = {
    'DIYSelf-Service': 'DIY Self',
    'Drop-off (2Sabon 2Downy +Booster)': 'Drop-off (2S+2D+B)',
    'Full Service(1 Sabon 1DownyWash-Dry-Fold)': 'Full Svc (1S+1D)',
    'Full Service(2 Sabon 2Downy +Booster)': 'Full Svc (2S+2D+B)',
    'Drop-off (1Sabon 1Downy)': 'Drop-off (1S+1D)',
    'Drop-off (2Detergent, 2FabricConditioner+ Booste': 'Drop-off (2D+2FC+B)',
    'DIY Self-Service': 'DIY Self',
  }

  // Check for exact matches first
  if (shortMap[name]) return shortMap[name]

  // Check for partial matches
  for (const [key, value] of Object.entries(shortMap)) {
    if (name.includes(key) || key.includes(name)) return value
  }

  // If name is too long, truncate
  if (name.length > 20) {
    return name.substring(0, 18) + '…'
  }

  return name
}

const Dashboard = () => {
  const { aToken, dashData, getDashboardData } = useContext(AdminContext)

  useEffect(() => {
    if (aToken) getDashboardData()
  }, [aToken])

  if (!dashData) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] gap-4">
        <div className="w-8 h-8 border-2 border-blue-600 border-t-transparent animate-spin" />
        <p className="font-sans text-[10px] uppercase tracking-[0.3em] text-blue-300 font-bold">Loading dashboard…</p>
      </div>
    )
  }

  const {
    totalEarnings         = 0,
    totalAppointments     = 0,
    totalBranches         = 0,
    totalCustomers        = 0,
    statusCounts          = { completed: 0, pending: 0, cancelled: 0 },
    appointmentsByService: rawByService = [],
    earningsByMonth       = [],
    latestAppointments    = [],
  } = dashData

  // Filter out entries with null/undefined/empty names (deleted services)
  const appointmentsByService = rawByService
    .filter(item => item.name && item.name.trim() !== '' && item.name.toLowerCase() !== 'unknown')
    .map(item => ({
      ...item,
      shortName: shortenServiceName(item.name)
    }))

  const donutData = [
    { name: 'Completed', value: statusCounts.completed || 0 },
    { name: 'Pending',   value: statusCounts.pending   || 0 },
    { name: 'Cancelled', value: statusCounts.cancelled || 0 },
  ]

  const today = new Date().toLocaleDateString('en-PH', {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
  })

  const completionRate = totalAppointments > 0
    ? Math.round((statusCounts.completed / totalAppointments) * 100)
    : 0

  // ─── PDF EXPORT ──────────────────────────────────────────────────
  const handleExportPDF = () => {
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
    const now = new Date()
    const dateStr = now.toLocaleString('en-PH', { dateStyle: 'long', timeStyle: 'short' })

    // Header banner
    doc.setFillColor(37, 99, 235)
    doc.rect(0, 0, 210, 28, 'F')
    doc.setTextColor(255, 255, 255)
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(18)
doc.text(BRAND_NAME.toUpperCase(), 14, 14)
    doc.setFontSize(9)
    doc.setFont('helvetica', 'normal')
    doc.text('Dashboard Report', 14, 21)

    doc.setTextColor(60, 60, 60)
    doc.setFontSize(9)
    doc.text(`Generated: ${dateStr}`, 14, 36)

    // Overview summary
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(11)
    doc.setTextColor(37, 99, 235)
    doc.text('Overview', 14, 46)

    autoTable(doc, {
      startY: 50,
      head: [['Metric', 'Value']],
      body: [
        ['Total Earnings', `PHP ${Number(totalEarnings || 0).toLocaleString()}`],
        ['Total Appointments', totalAppointments],
        ['Total Customers', totalCustomers],
        ['Completion Rate', `${completionRate}%`],
        ['Completed', statusCounts.completed || 0],
        ['Pending', statusCounts.pending || 0],
        ['Cancelled', statusCounts.cancelled || 0],
      ],
      theme: 'grid',
      headStyles: { fillColor: [37, 99, 235], fontSize: 9, textColor: 255 },
      bodyStyles: { fontSize: 9 },
      columnStyles: { 0: { fontStyle: 'bold', cellWidth: 60 } },
    })

    // Earnings by month
    if (earningsByMonth?.length) {
      let y = doc.lastAutoTable.finalY + 12
      doc.setFont('helvetica', 'bold')
      doc.setFontSize(11)
      doc.setTextColor(37, 99, 235)
      doc.text('Earnings — Last 6 Months', 14, y)
      autoTable(doc, {
        startY: y + 4,
        head: [['Month', 'Earnings']],
        body: earningsByMonth.map(m => [
          m.month,
          `PHP ${Number(m.earnings || 0).toLocaleString()}`,
        ]),
        theme: 'grid',
        headStyles: { fillColor: [37, 99, 235], fontSize: 9, textColor: 255 },
        bodyStyles: { fontSize: 9 },
        columnStyles: { 0: { fontStyle: 'bold', cellWidth: 60 } },
      })
    }

    // Bookings by service
    if (appointmentsByService?.length) {
      let y = doc.lastAutoTable.finalY + 12
      doc.setFont('helvetica', 'bold')
      doc.setFontSize(11)
      doc.setTextColor(37, 99, 235)
      doc.text('Bookings by Service', 14, y)
      autoTable(doc, {
        startY: y + 4,
        head: [['Service', 'Bookings']],
        body: appointmentsByService.map(s => [s.name, s.count]),
        theme: 'grid',
        headStyles: { fillColor: [37, 99, 235], fontSize: 9, textColor: 255 },
        bodyStyles: { fontSize: 9 },
        columnStyles: { 0: { fontStyle: 'bold' } },
      })
    }

    // Latest appointments
    if (latestAppointments?.length) {
      let y = doc.lastAutoTable.finalY + 12
      doc.setFont('helvetica', 'bold')
      doc.setFontSize(11)
      doc.setTextColor(37, 99, 235)
      doc.text('Latest Appointments', 14, y)
      autoTable(doc, {
        startY: y + 4,
        head: [['Customer', 'Date', 'Time', 'Amount', 'Status']],
        body: latestAppointments.map(a => [
          a.userData?.name || '—',
          a.slotDate || '—',
          a.slotTime || '—',
          `PHP ${Number(a.finalAmount ?? a.totalAmount ?? 0).toLocaleString()}`,
          a.cancelled ? 'Cancelled' : a.isCompleted ? 'Completed' : 'Pending',
        ]),
        theme: 'grid',
        headStyles: { fillColor: [37, 99, 235], fontSize: 9, textColor: 255 },
        bodyStyles: { fontSize: 9 },
      })
    }

doc.save(`${BRAND_NAME.replace(/\s+/g, '')}-Dashboard-${now.toISOString().slice(0, 10)}.pdf`)
  }

  // ─── EXCEL EXPORT ────────────────────────────────────────────────
  const handleExportExcel = () => {
    const now = new Date()
    const wb = XLSX.utils.book_new()

    // Summary sheet
    const summarySheet = XLSX.utils.aoa_to_sheet([
      [`${BRAND_NAME.toUpperCase()} — Dashboard Report`],
      ['Generated', now.toLocaleString('en-PH')],
      [],
      ['Metric', 'Value'],
      ['Total Earnings', Number(totalEarnings || 0)],
      ['Total Appointments', totalAppointments],
      ['Total Customers', totalCustomers],
      ['Completion Rate (%)', completionRate],
      ['Completed', statusCounts.completed || 0],
      ['Pending', statusCounts.pending || 0],
      ['Cancelled', statusCounts.cancelled || 0],
    ])
    summarySheet['!cols'] = [{ wch: 26 }, { wch: 22 }]
    XLSX.utils.book_append_sheet(wb, summarySheet, 'Summary')

    // Earnings by month
    if (earningsByMonth?.length) {
      const ws = XLSX.utils.json_to_sheet(
        earningsByMonth.map(m => ({ Month: m.month, Earnings: Number(m.earnings || 0) }))
      )
      ws['!cols'] = [{ wch: 14 }, { wch: 18 }]
      XLSX.utils.book_append_sheet(wb, ws, 'Earnings by Month')
    }

    // Bookings by service
    if (appointmentsByService?.length) {
      const ws = XLSX.utils.json_to_sheet(
        appointmentsByService.map(s => ({ Service: s.name, Bookings: s.count }))
      )
      ws['!cols'] = [{ wch: 45 }, { wch: 12 }]
      XLSX.utils.book_append_sheet(wb, ws, 'Bookings by Service')
    }

    // Latest appointments
    if (latestAppointments?.length) {
      const ws = XLSX.utils.json_to_sheet(
        latestAppointments.map(a => ({
          Customer: a.userData?.name || '—',
          Email: a.userData?.email || '',
          Date: a.slotDate || '',
          Time: a.slotTime || '',
          Amount: Number(a.finalAmount ?? a.totalAmount ?? 0),
          Status: a.cancelled ? 'Cancelled' : a.isCompleted ? 'Completed' : 'Pending',
        }))
      )
      ws['!cols'] = [
        { wch: 24 }, { wch: 28 }, { wch: 12 },
        { wch: 10 }, { wch: 12 }, { wch: 12 },
      ]
      XLSX.utils.book_append_sheet(wb, ws, 'Latest Appointments')
    }

   XLSX.writeFile(wb, `${BRAND_NAME.replace(/\s+/g, '')}-Dashboard-${now.toISOString().slice(0, 10)}.xlsx`)
  }

  return (
    <div style={{ fontFamily: "'Georgia', serif" }} className="min-h-screen bg-neutral-50">

      {/* ── HERO HEADER ── */}
      <div
        className="relative overflow-hidden px-10 pt-12 pb-14"
        style={{ background: 'radial-gradient(ellipse at top right, rgba(255,255,255,0.12) 0%, transparent 60%), #2563eb' }}
      >
        {/* Background grid lines */}
        <div className="absolute inset-0 opacity-[0.04]"
          style={{
            backgroundImage: 'linear-gradient(white 1px, transparent 1px), linear-gradient(90deg, white 1px, transparent 1px)',
            backgroundSize: '48px 48px',
          }} />

        {/* Big decorative year watermark */}
        <div className="absolute right-10 top-1/2 -translate-y-1/2 font-sans font-black text-white opacity-[0.04] select-none pointer-events-none"
          style={{ fontSize: 'clamp(8rem, 18vw, 14rem)', lineHeight: 1, letterSpacing: '-0.06em' }}>
          {new Date().getFullYear()}
        </div>

        <div className="relative max-w-7xl mx-auto">
          <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-6">
            <div>
              <h1
                className="text-white font-sans font-black mb-2 leading-none"
                style={{ fontSize: 'clamp(2rem, 5vw, 3.5rem)', letterSpacing: '-0.04em' }}
              >
                Dashboard
              </h1>
              <p className="font-sans text-[10px] text-blue-300 uppercase tracking-[0.3em] font-semibold">{today}</p>
            </div>

            <div className="flex flex-wrap items-end gap-4">
              {/* Export buttons */}
              <div className="flex items-center gap-2">
                <button
                  onClick={handleExportPDF}
                  className="group relative overflow-hidden border border-white/30 bg-white/10 text-white font-sans text-[10px] tracking-[0.2em] uppercase font-bold px-4 py-2.5"
                  style={{ clipPath: 'polygon(0 0, calc(100% - 8px) 0, 100% 8px, 100% 100%, 0 100%)' }}
                >
                  <div className="absolute inset-0 bg-white/10 translate-x-full group-hover:translate-x-0 transition-transform duration-300 ease-out" />
                  <span className="relative">Export PDF</span>
                </button>
                <button
                  onClick={handleExportExcel}
                  className="group relative overflow-hidden border border-white/30 bg-white/10 text-white font-sans text-[10px] tracking-[0.2em] uppercase font-bold px-4 py-2.5"
                  style={{ clipPath: 'polygon(0 0, calc(100% - 8px) 0, 100% 8px, 100% 100%, 0 100%)' }}
                >
                  <div className="absolute inset-0 bg-white/10 translate-x-full group-hover:translate-x-0 transition-transform duration-300 ease-out" />
                  <span className="relative">Export Excel</span>
                </button>
              </div>

              {/* Quick KPI strip */}
              <div className="flex items-center gap-0 border border-white/10">
                {[
                  { label: 'Completion Rate', value: `${completionRate}%`,  color: 'text-emerald-300' },
                  { label: 'Customers',       value: totalCustomers,        color: 'text-sky-300'     },
                ].map((kpi, i) => (
                  <div key={i} className={`px-6 py-4 ${i < 1 ? 'border-r border-white/10' : ''}`}>
                    <p className="font-sans text-[9px] uppercase tracking-[0.25em] text-blue-300 font-bold mb-1">{kpi.label}</p>
                    <p className={`font-sans font-black text-xl ${kpi.color}`} style={{ letterSpacing: '-0.03em' }}>{kpi.value}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ── Thin accent bar ── */}
      <div className="h-[3px] w-full"
        style={{ background: 'linear-gradient(90deg, #2563eb 0%, #60a5fa 50%, transparent 100%)' }} />

      <div className="px-6 md:px-10 py-10 max-w-7xl mx-auto space-y-14">

        {/* ── STAT CARDS ── */}
        <div>
          <SectionLabel>Overview</SectionLabel>
          <Divider />
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
            <StatCard label="Total Earnings" value={`₱${totalEarnings.toLocaleString()}`} sub="All-time revenue" />
            <StatCard label="Total Appointments" value={totalAppointments}                     sub="All bookings"      />
            <StatCard label="Customers"          value={totalCustomers}                        sub="Registered users"  />
          </div>
        </div>

        {/* ── CHARTS ── */}
        <div>
          <SectionLabel>Analytics</SectionLabel>
          <Divider />
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">

            {/* Area chart */}
            <div className="lg:col-span-2 bg-white border border-blue-100 px-7 py-8"
              style={{ clipPath: 'polygon(0 0, calc(100% - 14px) 0, 100% 14px, 100% 100%, 0 100%)' }}>
              <div className="flex items-center justify-between mb-6">
                <p className="font-sans text-xs uppercase tracking-[0.25em] text-neutral-700 font-bold">Earnings — Last 6 Months</p>
                <span className="font-sans text-[9px] uppercase tracking-[0.2em] text-blue-400 font-bold border border-blue-100 px-2 py-1">Monthly</span>
              </div>
              <ResponsiveContainer width="100%" height={230}>
                <AreaChart data={earningsByMonth} margin={{ top: 5, right: 10, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="aEarningsGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%"  stopColor={PRIMARY} stopOpacity={0.18} />
                      <stop offset="95%" stopColor={PRIMARY} stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <XAxis dataKey="month"
                    tick={{ fontSize: 10, fill: '#2563eb', fontFamily: 'sans-serif', fontWeight: 700, letterSpacing: 2 }}
                    axisLine={false} tickLine={false} />
                  <YAxis
                    tick={{ fontSize: 10, fill: '#60a5fa', fontFamily: 'sans-serif', fontWeight: 600 }}
                    axisLine={false} tickLine={false}
                    tickFormatter={v => `₱${v >= 1000 ? `${(v / 1000).toFixed(0)}k` : v}`} />
                  <Tooltip content={<EarningsTooltip />} />
                  <Area type="monotone" dataKey="earnings" stroke={PRIMARY} strokeWidth={2.5}
                    fill="url(#aEarningsGrad)"
                    dot={{ r: 4, fill: '#fff', stroke: PRIMARY, strokeWidth: 2 }}
                    activeDot={{ r: 6, fill: PRIMARY, stroke: '#fff', strokeWidth: 2 }} />
                </AreaChart>
              </ResponsiveContainer>
            </div>

            {/* Donut */}
            <div className="bg-white border border-blue-100 px-7 py-8"
              style={{ clipPath: 'polygon(0 0, calc(100% - 14px) 0, 100% 14px, 100% 100%, 0 100%)' }}>
              <div className="flex items-center justify-between mb-6">
                <p className="font-sans text-xs uppercase tracking-[0.25em] text-neutral-700 font-bold">Status Split</p>
              </div>
              <ResponsiveContainer width="100%" height={230}>
                <PieChart>
                  <Pie data={donutData} cx="50%" cy="45%" innerRadius={58} outerRadius={85}
                    paddingAngle={4} dataKey="value" strokeWidth={0}>
                    {donutData.map((entry, i) => (
                      <Cell key={i}
                        fill={entry.name === 'Completed' ? COLORS.completed : entry.name === 'Pending' ? COLORS.pending : COLORS.cancelled} />
                    ))}
                  </Pie>
                  <Legend iconType="square" iconSize={8}
                    formatter={v => (
                      <span style={{ fontFamily: 'sans-serif', fontSize: 9, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.2em', color: '#6b7280' }}>
                        {v}
                      </span>
                    )} />
                  <Tooltip
                    contentStyle={{ fontFamily: 'sans-serif', fontSize: 11, fontWeight: 700, border: '1px solid #dbeafe', borderRadius: 0 }} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>

        {/* ── BOOKINGS BREAKDOWN ── */}
        <div>
          <SectionLabel>Bookings Breakdown</SectionLabel>
          <Divider />
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">

            {/* Bar chart */}
            <div className="bg-white border border-blue-100 px-7 py-8"
              style={{ clipPath: 'polygon(0 0, calc(100% - 14px) 0, 100% 14px, 100% 100%, 0 100%)' }}>
              <p className="font-sans text-xs uppercase tracking-[0.25em] text-neutral-700 font-bold mb-6">By Service</p>
              {appointmentsByService.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-[220px] gap-3">
                  <div className="w-8 h-8 border border-dashed border-blue-200 flex items-center justify-center">
                    <span className="text-blue-300 text-xs">—</span>
                  </div>
                  <p className="font-sans text-[10px] uppercase tracking-widest text-neutral-300 font-semibold">No data yet</p>
                </div>
              ) : (
                <ResponsiveContainer width="100%" height={220}>
                  <BarChart data={appointmentsByService} layout="vertical" margin={{ top: 0, right: 10, left: 0, bottom: 0 }}>
                    <XAxis type="number"
                      tick={{ fontSize: 10, fill: '#60a5fa', fontFamily: 'sans-serif', fontWeight: 600 }}
                      axisLine={false} tickLine={false} />
                    <YAxis type="category" dataKey="shortName" width={100}
                      tick={{ fontSize: 9, fill: '#374151', fontFamily: 'sans-serif', fontWeight: 700 }}
                      axisLine={false} tickLine={false} />
                    <Tooltip
                      cursor={{ fill: '#eff6ff' }}
                      formatter={(v, name, props) => {
                        const originalName = props.payload?.name || ''
                        return [v, originalName]
                      }}
                      contentStyle={{ fontFamily: 'sans-serif', fontSize: 11, fontWeight: 700, border: '1px solid #dbeafe', borderRadius: 0 }} />
                    <Bar dataKey="count" radius={0}>
                      {appointmentsByService.map((_, i) => (
                        <Cell key={i} fill={BAR_COLORS[i % BAR_COLORS.length]} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>

            {/* Latest appointments table */}
            <div className="lg:col-span-2 bg-white border border-blue-100 px-7 py-8"
              style={{ clipPath: 'polygon(0 0, calc(100% - 14px) 0, 100% 14px, 100% 100%, 0 100%)' }}>
              <div className="flex items-center justify-between mb-6">
                <p className="font-sans text-xs uppercase tracking-[0.25em] text-neutral-700 font-bold">Latest Appointments</p>
                {latestAppointments.length > 0 && (
                  <span className="font-sans text-[9px] uppercase tracking-[0.2em] text-blue-400 font-bold border border-blue-100 px-2 py-1">
                    {latestAppointments.length} records
                  </span>
                )}
              </div>

              {latestAppointments.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-[220px] gap-3">
                  <div className="w-8 h-8 border border-dashed border-blue-200 flex items-center justify-center">
                    <span className="text-blue-300 text-xs">—</span>
                  </div>
                  <p className="font-sans text-[10px] uppercase tracking-widest text-neutral-300 font-semibold">No appointments yet</p>
                </div>
              ) : (
                <div className="divide-y divide-blue-50">
                  {/* Header row */}
                  <div className="grid grid-cols-4 pb-3 border-b border-blue-100">
                    {['Customer', 'Date & Time', 'Amount', 'Status'].map(h => (
                      <p key={h} className="font-sans text-[9px] uppercase tracking-[0.3em] text-blue-300 font-bold">{h}</p>
                    ))}
                  </div>

                  {latestAppointments.map((appt) => (
                    <div
                      key={appt.id}
                      className="grid grid-cols-4 items-center py-3.5 hover:bg-blue-50/60 -mx-7 px-7 transition-colors cursor-default group">
                      {/* Customer */}
                      <div className="flex items-center gap-2.5">
                        {appt.userData?.image ? (
                          <img src={appt.userData.image}
                            className="w-7 h-7 object-cover flex-shrink-0 ring-1 ring-blue-100"
                            alt="" />
                        ) : (
                          <div className="w-7 h-7 bg-blue-600 flex items-center justify-center text-white font-black font-sans text-xs flex-shrink-0"
                            style={{ clipPath: 'polygon(0 0, calc(100% - 5px) 0, 100% 5px, 100% 100%, 0 100%)' }}>
                            {appt.userData?.name?.[0]?.toUpperCase() || '?'}
                          </div>
                        )}
                        <span className="font-sans text-xs text-neutral-800 font-semibold truncate max-w-[80px] group-hover:text-blue-700 transition-colors">
                          {appt.userData?.name || '—'}
                        </span>
                      </div>

                      {/* Date & Time */}
                      <div>
                        <p className="font-sans text-xs text-neutral-700 font-semibold">{appt.slotDate}</p>
                        <p className="font-sans text-[10px] text-neutral-400 font-medium">{appt.slotTime}</p>
                      </div>

                      {/* Amount */}
                      <p className="font-sans text-sm font-black text-blue-800" style={{ letterSpacing: '-0.02em' }}>
                        ₱{(appt.finalAmount ?? appt.totalAmount ?? 0).toLocaleString()}
                      </p>

                      {/* Status */}
                      <StatusChip appt={appt} />
                    </div>
                  ))}
                </div>
              )}
            </div>

          </div>
        </div>

      </div>
    </div>
  )
}

export default Dashboard