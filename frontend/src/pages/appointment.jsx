import React, { useEffect, useRef, useState, useContext } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { AppContext } from '../context/AppContext'
import RelatedBranches from '../components/RelatedBranches'
import axios from 'axios'
import { toast } from 'react-toastify'

const STEPS = ['Service', 'Weight & Details', 'Add-ons', 'Schedule & Confirm']

const KG_OPTIONS = [1, 2, 3, 4, 5, 6, 7]

// Maximum advance booking window (days from today)
const MAX_ADVANCE_DAYS = 7

// ─── Max length constraints ──────────────────────────────────────────
const MAX_ADDRESS_LINE2        = 100   // unit / floor / landmark
const MAX_SPECIAL_INSTRUCTIONS = 500   // special instructions

// Sanitizer for optional address line 2 (silent — no live counter)
const sanitizeAddressLine2 = (v) => String(v || '').slice(0, MAX_ADDRESS_LINE2)

// Sanitizer for special instructions
const sanitizeInstructions = (v) => String(v || '').slice(0, MAX_SPECIAL_INSTRUCTIONS)

const PAYMENT_METHODS = [
  { value: 'cash',   label: 'Cash', desc: 'Pay in cash when you receive your laundry (on delivery, or at the branch if you pick it up).' },
  { value: 'online', label: 'Online Payment',   desc: 'Pay via GCash, card, or bank transfer through a secure payment link sent once your laundry is weighed.' },
]

const scrollTop = () => window.scrollTo({ top: 0, behavior: 'smooth' })

const formatAddress = (address) => {
  if (!address) return null
  if (typeof address === 'string') return address
  return [address.line1, address.line2].filter(Boolean).join(', ')
}

const inputCls =
  'w-full px-4 py-3 border border-blue-100 font-sans text-sm text-neutral-700 placeholder-neutral-300 focus:outline-none focus:border-blue-400 transition-colors bg-white'

const TIME_SLOTS = [
  // Morning — 2-hour intervals
  '08:00', '10:00', '12:00', '14:00', '16:00',
  // Late afternoon — 10-minute intervals
  '16:10', '16:20', '16:30', '16:40', '16:50',
  '17:00', '17:10', '17:20', '17:30', '17:40', '17:50',
  '18:00',
]

const getTodayManila = () =>
  new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' })

const getAvailableTimeSlots = (selectedDate) => {
  const todayStr = getTodayManila()
  if (selectedDate !== todayStr) return TIME_SLOTS

  const now = new Date()
  const cutoff = now.getHours() * 60 + now.getMinutes() + 30
  return TIME_SLOTS.filter(slot => {
    const [h, m] = slot.split(':').map(Number)
    return h * 60 + m > cutoff
  })
}

const isPastDate = (dateStr) => {
  if (!dateStr) return false
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const date = new Date(dateStr + 'T00:00:00')
  return date < today
}

let basketSeq = 0
const makeBasket = (service) => ({
  basketKey: `b-${Date.now()}-${basketSeq++}`,
  serviceId: service.id,
  service,
  kg: null,
})

let mapsPromise = null
const loadGoogleMaps = () => {
  if (window.google?.maps?.importLibrary) return Promise.resolve()
  if (mapsPromise) return mapsPromise
  mapsPromise = new Promise((resolve, reject) => {
    (function (g) {
      let h, a, k
      const p = 'The Google Maps JavaScript API'
      const c = 'google', l = 'importLibrary', q = '__ib__'
      const m = document
      let b = window
      b = b[c] || (b[c] = {})
      const d = b.maps || (b.maps = {})
      const r = new Set()
      const e = new URLSearchParams()
      const u = () => h || (h = new Promise(async (f, n) => {
        await (a = m.createElement('script'))
        e.set('libraries', [...r] + '')
        for (k in g) e.set(k.replace(/[A-Z]/g, (t) => '_' + t[0].toLowerCase()), g[k])
        e.set('callback', c + '.maps.' + q)
        a.src = `https://maps.${c}apis.com/maps/api/js?` + e
        d[q] = f
        a.onerror = () => { h = null; reject(new Error(p + ' could not load.')) }
        a.nonce = m.querySelector('script[nonce]')?.nonce || ''
        m.head.append(a)
      }))
      d[l] ? console.warn(p + ' only loads once. Ignoring:', g) : (d[l] = (f, ...n) => r.add(f) && u().then(() => d[l](f, ...n)))
    })({ key: import.meta.env.VITE_GOOGLE_MAPS_API_KEY, v: 'weekly' })
    resolve()
  })
  return mapsPromise
}

export const AddressPicker = ({ value, onSelect }) => {
  const boxRef = useRef(null)
  const mapDivRef = useRef(null)
  const onSelectRef = useRef(onSelect)
  const valueRef = useRef(value)
  onSelectRef.current = onSelect
  valueRef.current = value
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let cancelled = false
    let acEl = null

    const init = async () => {
      try {
        await loadGoogleMaps()
        const { PlaceAutocompleteElement } = await google.maps.importLibrary('places')
        const { Map } = await google.maps.importLibrary('maps')
        const { AdvancedMarkerElement } = await google.maps.importLibrary('marker')
        if (cancelled || !boxRef.current || !mapDivRef.current) return

        const start = valueRef.current?.lat
          ? { lat: valueRef.current.lat, lng: valueRef.current.lng }
          : { lat: 14.5176, lng: 121.0509 }

        const map = new Map(mapDivRef.current, {
          center: start,
          zoom: valueRef.current?.lat ? 17 : 13,
          mapId: 'DEMO_MAP_ID',
          disableDefaultUI: true,
          zoomControl: true,
        })

        const marker = new AdvancedMarkerElement({
          map: valueRef.current?.lat ? map : null,
          position: start,
          gmpDraggable: true,
        })

        const showPin = (lat, lng) => {
          const pos = { lat, lng }
          marker.position = pos
          marker.map = map
          map.setCenter(pos)
          map.setZoom(17)
        }

        marker.addListener('dragend', () => {
          const p = marker.position
          const lat = typeof p.lat === 'function' ? p.lat() : p.lat
          const lng = typeof p.lng === 'function' ? p.lng() : p.lng
          onSelectRef.current({ lat, lng })
        })

        acEl = new PlaceAutocompleteElement({ includedRegionCodes: ['ph'] })
        acEl.style.colorScheme = 'light'
        acEl.style.width = '100%'
        boxRef.current.appendChild(acEl)

        let debounceTimer = null
        const wrapper = boxRef.current
        const onInputCapture = (ev) => {
          const value = (ev.target?.value ?? '').trim()
          if (value.length < 3) { ev.stopImmediatePropagation(); return }
          if (ev.__replayed) return
          ev.stopImmediatePropagation()
          clearTimeout(debounceTimer)
          debounceTimer = setTimeout(() => {
            const replay = new Event('input', { bubbles: true, composed: true })
            replay.__replayed = true
            ev.target.dispatchEvent(replay)
          }, 400)
        }
        wrapper.addEventListener('input', onInputCapture, true)

        const handleSelect = async (e) => {
          try {
            const place = e.placePrediction ? e.placePrediction.toPlace() : e.place
            await place.fetchFields({ fields: ['formattedAddress', 'location', 'id', 'addressComponents'] })
            const inTaguig =
              /taguig/i.test(place.formattedAddress || '') ||
              (place.addressComponents || []).some(c => /taguig/i.test(c.longText || ''))
            if (!inTaguig) {
              onSelectRef.current({ line1: '', lat: null, lng: null, placeId: null })
              toast.error('Sorry, we only serve addresses within Taguig City.')
              return
            }
            const lat = place.location.lat()
            const lng = place.location.lng()
            showPin(lat, lng)
            onSelectRef.current({
              line1: place.formattedAddress,
              lat, lng,
              placeId: place.id,
            })
          } catch {
            toast.error('Could not load that address. Please try another.')
          }
        }
        acEl.addEventListener('gmp-select', handleSelect)
        acEl.addEventListener('gmp-placeselect', handleSelect)
      } catch (err) {
        console.error('[AddressPicker] failed:', err)
        if (!cancelled) setFailed(true)
      }
    }

    init()
    return () => {
      cancelled = true
      if (boxRef.current) boxRef.current.replaceWith?.(boxRef.current)
      if (acEl && acEl.parentNode) acEl.parentNode.removeChild(acEl)
    }
  }, [])

  if (failed) {
    return <p className='font-sans text-xs text-red-400'>Map failed to load. Please refresh the page.</p>
  }

  return (
    <div className='space-y-3'>
      <div ref={boxRef} />
      <div
        ref={mapDivRef}
        className='w-full max-w-md border border-blue-100'
        style={{ height: '240px', aspectRatio: '16 / 9' }}
      />
      <p className='font-sans text-[10px] text-neutral-400'>
        Search your address and pick it from the suggestions. You can drag the pin to fine-tune the exact spot.
      </p>
    </div>
  )
}

const Appointment = () => {
  const { branchid } = useParams()
  const navigate = useNavigate()
  const { branches, currencySymbol, token, backendUrl, validatePromo, userData } = useContext(AppContext)

  const [branchInfo, setBranchInfo] = useState(null)
  const [step, setStep]             = useState(1)

  const [servicesList, setServicesList] = useState([])
  const [productsList, setProductsList] = useState([])
  const [allProducts,  setAllProducts]  = useState([])

  const [baskets, setBaskets] = useState([])

  const [sameAddress,         setSameAddress]         = useState(true)
  const [specialInstructions, setSpecialInstructions] = useState('')
  const [pickupAddress,       setPickupAddress]       = useState({ line1: '', line2: '' })
  const [deliveryAddress,     setDeliveryAddress]     = useState({ line1: '', line2: '' })
  const [pickupFromRecord,    setPickupFromRecord]    = useState(false)
  const [intakeMethod,        setIntakeMethod]        = useState('RIDER_PICKUP')
  const [fulfillmentMethod,   setFulfillmentMethod]   = useState('DELIVERY')

  const savedAddress = formatAddress(userData?.address)
  useEffect(() => {
    if (savedAddress && /taguig/i.test(savedAddress) && !pickupAddress.line1 && !pickupAddress.placeId) {
      setPickupAddress(p => ({ ...p, line1: savedAddress }))
      setPickupFromRecord(true)
    }
  }, [savedAddress])

  const [addOnQty, setAddOnQty] = useState({})

  const [selectedDate,           setSelectedDate]           = useState('')
  const [selectedTime,           setSelectedTime]           = useState('')
  const [preferredPaymentMethod, setPreferredPaymentMethod] = useState('cash')

  const [vatRate, setVatRate] = useState(0)

  const [promoInput,   setPromoInput]   = useState('')
  const [promoResult,  setPromoResult]  = useState(null)
  const [promoLoading, setPromoLoading] = useState(false)
  const [promoError,   setPromoError]   = useState('')

  const [loyaltyStatus, setLoyaltyStatus] = useState(null)
  const [luckySpin, setLuckySpin] = useState(null)

  useEffect(() => {
    const found = branches.find(b => b.id === branchid)
    setBranchInfo(found)
  }, [branchid, branches])

  useEffect(() => { window.scrollTo(0, 0) }, [branchid])

  useEffect(() => {
    const fetchData = async () => {
      try {
        const [s, v, p, inv] = await Promise.all([
          axios.get(backendUrl + '/api/user/services'),
          axios.get(backendUrl + '/api/settings/vat'),
          axios.get(backendUrl + '/api/products/active'),
          axios.get(backendUrl + `/api/inventory/public/${branchid}/in-stock`),
        ])
        if (s.data.success) setServicesList((s.data.data.services || []).filter(sv => sv.isActive !== false))
        if (v.data.success) setVatRate(v.data.data.vatRate ?? 0)
        if (p.data.success) {
          setAllProducts(p.data.data)
          if (inv.data?.success) {
            const inStock = new Set(inv.data.data.inStockIds)
            setProductsList(p.data.data.filter(prod => inStock.has(prod.id.toString())))
          } else {
            setProductsList(p.data.data)
          }
        }
      } catch {
        toast.error('Failed to load booking options')
      }
    }
    fetchData()
  }, [backendUrl, branchid])

  useEffect(() => {
    const fetchLoyalty = async () => {
      try {
        const { data } = await axios.get(backendUrl + '/api/user/loyalty-status', {
          headers: { token }
        })
        if (data.success) setLoyaltyStatus(data.data)
      } catch (error) {
        console.error('Failed to load loyalty status:', error.message)
      }

      try {
        const { data } = await axios.get(backendUrl + '/api/user/lucky-wheel/unredeemed', {
          headers: { token }
        })
        const spins = Array.isArray(data.data?.spins) ? data.data.spins : []
        setLuckySpin(spins.find((s) => s.prizeType === 'FREE_DISCOUNT') || null)
      } catch (error) {
        console.error('Failed to load lucky wheel prize:', error.message)
      }
    }
    if (token) fetchLoyalty()
  }, [token])

  useEffect(() => {
    if (step !== 3) return
    Promise.all([
      axios.get(backendUrl + '/api/products/active'),
      axios.get(backendUrl + `/api/inventory/public/${branchid}/in-stock`),
    ]).then(([p, inv]) => {
      if (p.data?.success) {
        setAllProducts(p.data.data)
        if (inv.data?.success) {
          const inStock = new Set(inv.data.data.inStockIds)
          setProductsList(p.data.data.filter(prod => inStock.has(prod.id.toString())))
        } else {
          setProductsList(p.data.data)
        }
      }
    }).catch(() => {})
  }, [step])

  useEffect(() => {
    if (selectedDate) {
      if (isPastDate(selectedDate)) {
        setSelectedDate('')
        setSelectedTime('')
        toast.warning('Your selected date has passed. Please choose a new date.')
        return
      }
      if (selectedTime) {
        const available = getAvailableTimeSlots(selectedDate)
        if (!available.includes(selectedTime)) setSelectedTime('')
      }
    }
  }, [selectedDate])

  useEffect(() => {
    if (step === 4 && selectedDate && isPastDate(selectedDate)) {
      setSelectedDate('')
      setSelectedTime('')
      toast.warning('Your previously selected date has passed. Please pick a new one.')
    }
  }, [step])

  const getQtyForService = (serviceId) => baskets.filter(b => b.serviceId === serviceId).length

  const MAX_BASKETS = 10 // 10 baskets x 7 kg = 70 kg max

  const addBasket = (service) => {
    if (!token) { toast.warning('Please login first'); return navigate('/login') }
    if (baskets.length >= MAX_BASKETS) {
      return toast.warning('Maximum of 10 baskets (70 kg) per booking.')
    }
    setBaskets(prev => [...prev, makeBasket(service)])
  }

  const removeLastBasketForService = (serviceId) => {
    setBaskets(prev => {
      const idx = [...prev].reverse().findIndex(b => b.serviceId === serviceId)
      if (idx === -1) return prev
      const realIdx = prev.length - 1 - idx
      return prev.filter((_, i) => i !== realIdx)
    })
  }

  const setBasketKg = (basketKey, kg) => {
    setBaskets(prev => prev.map(b => b.basketKey === basketKey ? { ...b, kg } : b))
  }

  const selectedAddOns = baskets.flatMap((b, idx) =>
    productsList
      .filter(p => addOnQty[`${b.basketKey}:${p.id}`] > 0)
      .map(p => ({
        productId: p.id,
        name: p.name,
        price: p.price,
        quantity: addOnQty[`${b.basketKey}:${p.id}`],
        basketIndex: idx,
      }))
  )

  const basketsTotal = baskets.reduce((sum, b) => sum + (b.service?.price || 0), 0)
  const addOnsTotal   = selectedAddOns.reduce((sum, a) => sum + a.price * a.quantity, 0)
  const totalAmount   = basketsTotal + addOnsTotal
  const riderTrips    = (intakeMethod === 'RIDER_PICKUP' ? 1 : 0) + (fulfillmentMethod === 'DELIVERY' ? 1 : 0)
  const deliveryFee   = baskets.length > 0 && riderTrips > 0 ? (15 + 10 * (baskets.length - 1)) * riderTrips : 0

  const autoPromo = (() => {
    if (!loyaltyStatus) return null
    if (loyaltyStatus.fifteenthStampReward?.code) {
      return { ...loyaltyStatus.fifteenthStampReward, tier: '15th' }
    }
    if (loyaltyStatus.tenthStampReward?.code) {
      return { ...loyaltyStatus.tenthStampReward, tier: '10th' }
    }
    if (loyaltyStatus.fifthStampReward?.code) {
      return { ...loyaltyStatus.fifthStampReward, tier: '5th' }
    }
    return null
  })()

  const autoPromoDiscount = autoPromo
    ? autoPromo.discountType === 'percent'
      ? totalAmount * (autoPromo.discountValue / 100)
      : autoPromo.discountValue
    : 0

  const luckyDiscount = luckySpin ? Math.min(50, Math.max(0, totalAmount - (autoPromo ? autoPromoDiscount : (promoResult?.discountAmount ?? 0)))) : 0
  const discountAmount = (autoPromo ? autoPromoDiscount : (promoResult?.discountAmount ?? 0)) + luckyDiscount
  const discountedBase = totalAmount - discountAmount + deliveryFee

  const finalAmount    = parseFloat(discountedBase.toFixed(2))
  const vatAmount      = parseFloat((finalAmount - finalAmount / (1 + vatRate)).toFixed(2))
  const vatPercent     = Math.round(vatRate * 100)

  useEffect(() => {
    if (promoResult) { setPromoResult(null); setPromoInput(''); setPromoError('') }
  }, [totalAmount])

  const getMinDate = () => getTodayManila()
  const getMaxDate = () => {
    const [y, m, d] = getTodayManila().split('-').map(Number)
    return new Date(Date.UTC(y, m - 1, d + MAX_ADVANCE_DAYS)).toISOString().split('T')[0]
  }

  const isSlotFull = (date, time) => {
    if (!branchInfo?.slotsBooked) return false
    const slots = branchInfo.slotsBooked[date]
    if (!Array.isArray(slots)) return false
    return slots.filter(t => t === time).length >= 5
  }

  const availableSlots = selectedDate ? getAvailableTimeSlots(selectedDate) : TIME_SLOTS

  const MAX_QTY_PER_PRODUCT = 3

  const setQty = (basketKey, productId, value) => {
    const key = `${basketKey}:${productId}`
    const qty = Math.max(0, Math.min(MAX_QTY_PER_PRODUCT, parseInt(value) || 0))
    setAddOnQty(prev => ({ ...prev, [key]: qty }))
  }
  const incrementQty = (basketKey, productId) => {
    const key = `${basketKey}:${productId}`
    setAddOnQty(prev => ({ ...prev, [key]: Math.min(MAX_QTY_PER_PRODUCT, (prev[key] || 0) + 1) }))
  }
  const decrementQty = (basketKey, productId) => {
    const key = `${basketKey}:${productId}`
    setAddOnQty(prev => ({ ...prev, [key]: Math.max(0, (prev[key] || 0) - 1) }))
  }

  const goNext = () => {
    if (step === 1 && baskets.length === 0)
      return toast.error('Please select at least one service')
    if (step === 2) {
      if (intakeMethod === 'RIDER_PICKUP' && !pickupAddress.placeId && !(pickupFromRecord && pickupAddress.line1)) return toast.error('Please search and select your pickup address from the suggestions')
      if (fulfillmentMethod === 'DELIVERY' && (intakeMethod === 'SELF_DROPOFF' || !sameAddress) && !deliveryAddress.placeId) return toast.error('Please search and select your delivery address from the suggestions')
      for (const b of baskets) {
        if (!b.kg) return toast.error(`Please declare weight for "${b.service.name}" (Basket)`)
      }
    }
    setStep(s => s + 1)
    scrollTop()
  }

  const goBack = (toStep) => { setStep(toStep); scrollTop() }

  const applyPromo = async () => {
    if (!promoInput.trim()) return
    setPromoLoading(true); setPromoError(''); setPromoResult(null)
    try {
      const result = await validatePromo(promoInput.trim(), totalAmount)
      setPromoResult(result)
      toast.success(`Promo applied! You save ${currencySymbol}${result.discountAmount.toFixed(2)}`)
    } catch (err) {
      setPromoError(err.response?.data?.message || err.message || 'Invalid promo code')
    } finally {
      setPromoLoading(false)
    }
  }

  const removePromo = () => { setPromoResult(null); setPromoInput(''); setPromoError('') }

  const bookAppointment = async () => {
    if (!selectedDate || !selectedTime) return toast.error('Please select date and time')
    if (isPastDate(selectedDate)) return toast.error('Selected date has already passed.')
    const todayStr = getTodayManila()
    if (selectedDate === todayStr) {
      const available = getAvailableTimeSlots(selectedDate)
      if (!available.includes(selectedTime)) return toast.error('That time slot has already passed.')
    }
    if (selectedDate > getMaxDate()) {
      return toast.error(`Bookings can only be made up to ${MAX_ADVANCE_DAYS} days in advance.`)
    }
    if (isSlotFull(selectedDate, selectedTime))
      return toast.warning('This time slot is already full. Please choose another time.')

    try {
      const servicesPayload = baskets.map(b => ({
        serviceId: b.serviceId,
        kg: b.kg,
      }))

      const { data } = await axios.post(
        backendUrl + '/api/user/book-appointment',
        {
          branchId: branchid,
          slotDate: selectedDate,
          slotTime: selectedTime,
          services: servicesPayload,
          addOns:   selectedAddOns,
          specialInstructions,
          pickupAddress: intakeMethod === 'RIDER_PICKUP' ? pickupAddress : undefined,
          deliveryAddress: fulfillmentMethod !== 'DELIVERY' ? undefined : (sameAddress && intakeMethod === 'RIDER_PICKUP' ? pickupAddress : deliveryAddress),
          intakeMethod,
          fulfillmentMethod,
          promoCode: autoPromo?.code || promoResult?.code || null,
          preferredPaymentMethod,
        },
        { headers: { token } }
      )
      if (data.success) { toast.success(data.message); navigate('/my-appointments') }
      else toast.error(data.message)
    } catch (error) {
      toast.error(error.response?.data?.message || error.message)
    }
  }

  if (!branchInfo) return null

  const CATEGORY_LABELS = {
    detergent:   'Detergents',
    conditioner: 'Conditioners',
    bleach:      'Bleach',
    other:       'Others',
  }
  const productsByCategory = productsList.reduce((acc, p) => {
    const cat = p.category || 'other'
    if (!acc[cat]) acc[cat] = []
    acc[cat].push(p)
    return acc
  }, {})

  const branchAddress = formatAddress(branchInfo.address)

  const SectionLabel = ({ children }) => (
    <span className='uppercase tracking-[0.35em] text-[10px] text-blue-400 font-sans block mb-3'>
      {children}
    </span>
  )

  const Divider = () => <div className='h-px bg-blue-100 mb-6' />

  const PriceBreakdown = () => (
    <div className='border border-blue-100 bg-blue-50/40 px-6 py-5 mt-2'>
      <SectionLabel>Price Breakdown</SectionLabel>
      <div className='font-sans text-sm space-y-1.5'>
        {baskets.map((b, idx) => (
          <div key={b.basketKey} className='flex justify-between text-neutral-600'>
            <span>Basket {idx + 1} — {b.service.name}{b.kg ? ` (${b.kg}kg declared)` : ''}</span>
            <span>₱{b.service.price.toFixed(2)}</span>
          </div>
        ))}
        {addOnsTotal > 0 && (
          <div className='flex justify-between text-neutral-600'>
            <span>Add-ons</span><span>₱{addOnsTotal.toFixed(2)}</span>
          </div>
        )}
        <div className='flex justify-between text-neutral-600'>
          <span>Subtotal</span><span>₱{totalAmount.toFixed(2)}</span>
        </div>
        {(autoPromo || promoResult) && (
          <div className='flex justify-between text-green-600'>
            <span>
              {autoPromo
                ? ` ${autoPromo.tier} stamp reward — ${autoPromo.code}`
                : `Discount — ${promoResult?.code || ''}`
              }
            </span>
            <span>−₱{(autoPromo ? autoPromoDiscount : (promoResult?.discountAmount ?? 0)).toFixed(2)}</span>
          </div>
        )}
        {luckyDiscount > 0 && (
          <div className='flex justify-between text-purple-600'>
            <span>Lucky Wheel — ₱50 OFF</span>
            <span>−₱{luckyDiscount.toFixed(2)}</span>
          </div>
        )}
        {deliveryFee > 0 && (
          <div className='flex justify-between text-neutral-600'>
            <span>Delivery fee ({baskets.length} {baskets.length === 1 ? 'basket' : 'baskets'})</span>
            <span>₱{deliveryFee.toFixed(2)}</span>
          </div>
        )}
        <div className='h-px bg-blue-200 my-1' />
        <div className='flex justify-between text-blue-700 font-bold text-base'>
          <span>Estimated Total</span>
          <span>₱{finalAmount.toFixed(2)}</span>
        </div>
        {vatAmount > 0 && (
          <p className='font-sans text-[10px] text-neutral-400 text-right'>
            Price is VAT inclusive (includes ₱{vatAmount.toFixed(2)} VAT, {vatPercent}%)
          </p>
        )}
        <p className='font-sans text-[10px] text-neutral-400 mt-1'>
          Price is fixed per load/package — weight is only checked for the 7kg-per-load capacity limit and does not change your total.
        </p>
      </div>
    </div>
  )

  const NavButtons = ({ backStep, onNext, nextLabel = 'Next →', disabled = false }) => (
    <div className='flex gap-3 pt-4'>
      {backStep && (
        <button
          onClick={() => goBack(backStep)}
          className='px-8 py-3 font-sans text-xs tracking-widest uppercase font-bold border border-blue-200 text-blue-400 hover:border-blue-400 hover:text-blue-600 transition-colors'
          style={{ clipPath: 'polygon(0 0, calc(100% - 8px) 0, 100% 8px, 100% 100%, 0 100%)' }}
        >
          ← Back
        </button>
      )}
      <button
        onClick={onNext}
        disabled={disabled}
        className='group relative overflow-hidden bg-blue-600 text-white px-10 py-3 font-sans text-xs tracking-widest uppercase font-bold inline-flex items-center gap-3 disabled:opacity-40 disabled:cursor-not-allowed'
        style={{ clipPath: 'polygon(0 0, calc(100% - 8px) 0, 100% 8px, 100% 100%, 0 100%)' }}
      >
        <span className='relative z-10'>{nextLabel}</span>
        <div className='absolute inset-0 bg-blue-800 translate-x-full group-hover:translate-x-0 transition-transform duration-300 ease-out' />
      </button>
    </div>
  )

  return (
    <div style={{ fontFamily: "'Georgia', serif" }} className='bg-white'>

      <div className='font-bold px-6 md:px-16 pt-14 pb-0'>
        <SectionLabel>Book an Appointment</SectionLabel>
        <Divider />
        <div className='flex flex-col md:flex-row gap-0 items-stretch mb-16'>
          <div className='w-full md:w-2/5 overflow-hidden'>
            <img src={branchInfo.image} alt={branchInfo.name}
              className='w-full h-full object-cover' style={{ maxHeight: '340px' }} />
          </div>
          <div className='flex-1 bg-blue-600 px-8 md:px-12 py-10 flex flex-col justify-center gap-4 relative overflow-hidden'>
            <div className='absolute top-0 left-0 w-full h-full pointer-events-none'
              style={{ background: 'radial-gradient(ellipse at top right, rgba(255,255,255,0.12) 0%, transparent 60%)' }} />
            <span className='uppercase tracking-[0.35em] text-[10px] text-white/40 font-sans relative z-10'>Selfie Wash</span>
            <h1 className='leading-none text-white relative z-10'
              style={{ fontSize: 'clamp(28px, 4vw, 52px)', fontWeight: 700, letterSpacing: '-0.03em' }}>
              {branchInfo.name}
            </h1>
            {branchAddress && (
              <p className='text-white/60 font-sans text-sm flex items-center gap-2 relative z-10'>
                <svg xmlns='http://www.w3.org/2000/svg' className='w-3.5 h-3.5 flex-shrink-0' fill='none' viewBox='0 0 24 24' stroke='currentColor' strokeWidth={2}>
                  <path strokeLinecap='round' strokeLinejoin='round' d='M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z' />
                  <path strokeLinecap='round' strokeLinejoin='round' d='M15 11a3 3 0 11-6 0 3 3 0 016 0z' />
                </svg>
                {branchAddress}
              </p>
            )}
            <p className='text-white/60 font-sans text-sm leading-relaxed relative z-10'>{branchInfo.about}</p>
            <div className='h-px bg-white/10 relative z-10' />
            <p className='font-sans text-sm text-white/40 relative z-10'>
              Estimated Total:{' '}
              <span className='text-white font-bold text-lg'>
                {totalAmount > 0 ? `₱${finalAmount.toFixed(2)}` : 'To be computed'}
              </span>
            </p>
          </div>
        </div>
      </div>

      <div className='px-6 md:px-16 mb-12'>
        <div className='flex items-center gap-0'>
          {STEPS.map((label, i) => {
            const num      = i + 1
            const isActive = step === num
            const isDone   = step > num
            return (
              <React.Fragment key={num}>
                <div className={`flex items-center gap-2 px-4 py-2.5 border transition-colors duration-200 ${
                  isDone   ? 'bg-blue-600 border-blue-600' :
                  isActive ? 'bg-blue-50 border-blue-400' :
                             'bg-white border-blue-100'
                }`}>
                  <span className={`font-sans text-xs font-bold w-5 h-5 flex items-center justify-center rounded-full ${
                    isDone   ? 'bg-white text-blue-600' :
                    isActive ? 'bg-blue-600 text-white' :
                               'bg-blue-100 text-blue-300'
                  }`}>
                    {isDone ? '✓' : num}
                  </span>
                  <span className={`font-sans text-xs uppercase tracking-widest hidden sm:block ${
                    isDone ? 'text-white' : isActive ? 'text-blue-700 font-bold' : 'text-blue-200'
                  }`}>{label}</span>
                </div>
                {i < STEPS.length - 1 && (
                  <div className={`h-px flex-1 max-w-[32px] ${step > num ? 'bg-blue-600' : 'bg-blue-100'}`} />
                )}
              </React.Fragment>
            )
          })}
        </div>
      </div>

      <div className='px-6 md:px-16 pb-20'>

        {step === 1 && (
          <div>
            <SectionLabel>Step 01 — Choose Your Service</SectionLabel>
            <Divider />
            <h2 className='leading-none text-blue-900 mb-4'
              style={{ fontSize: 'clamp(28px, 4vw, 52px)', fontWeight: 700, letterSpacing: '-0.03em' }}>
              Select Service.
            </h2>
            <p className='font-sans text-xs text-neutral-400 mb-8'>
              Each service is a fixed-price package (max 7kg per load). Need more than one load?
              Just add another basket of the same or a different service below — one load = one basket.
            </p>

            <div className='flex flex-col gap-3 mb-6'>
              {servicesList.filter(service => branchInfo.speciality?.includes(service.name)).map(service => {
                const qty = getQtyForService(service.id)
                return (
                  <div key={service.id}
                    className={`flex items-center justify-between px-5 py-4 border transition-colors duration-200 ${
                      qty > 0 ? 'bg-blue-50 border-blue-400' : 'bg-white border-blue-100'
                    }`}
                    style={{ clipPath: 'polygon(0 0, calc(100% - 8px) 0, 100% 8px, 100% 100%, 0 100%)' }}
                  >
                    <div>
                      <p className='font-sans text-sm font-bold text-neutral-700'>{service.name}</p>
                      <p className='font-sans text-xs text-blue-500 font-semibold mt-0.5'>₱{service.price.toFixed(2)} / load</p>
                    </div>
                    <div className='flex items-center gap-3'>
                      <button onClick={() => removeLastBasketForService(service.id)} disabled={qty === 0}
                        className={`w-8 h-8 font-sans font-bold text-sm flex items-center justify-center border transition-colors ${
                          qty > 0 ? 'border-blue-600 text-blue-600 hover:bg-blue-600 hover:text-white' : 'border-blue-100 text-blue-200 cursor-not-allowed'
                        }`}>−</button>
                      <span className='font-sans text-sm font-bold text-blue-700 w-6 text-center'>{qty}</span>
                      <button onClick={() => addBasket(service)} disabled={baskets.length >= MAX_BASKETS}
                        className={`w-8 h-8 font-sans font-bold text-sm flex items-center justify-center border transition-colors ${
                          baskets.length >= MAX_BASKETS ? 'border-blue-100 text-blue-200 cursor-not-allowed' : 'border-blue-600 text-blue-600 hover:bg-blue-600 hover:text-white'
                        }`}>+</button>
                    </div>
                  </div>
                )
              })}
            </div>

            {baskets.length > 0 && (
              <div className='border border-blue-100 bg-blue-50/40 px-6 py-4 mb-6 font-sans text-sm'>
                <div className='flex items-center justify-between mb-2'>
                  <span className='text-neutral-400 uppercase tracking-widest text-[10px]'>Selected Baskets</span>
                  <span className='text-blue-400 text-xs'>{baskets.length} basket{baskets.length > 1 ? 's' : ''}</span>
                </div>
                <div className='flex flex-wrap gap-2'>
                  {baskets.map((b, idx) => (
                    <span key={b.basketKey} className='inline-flex items-center gap-2 bg-blue-100 text-blue-700 px-3 py-1 font-sans text-xs font-bold'>
                      #{idx + 1} {b.service.name}<span className='text-blue-400'>₱{b.service.price.toFixed(2)}</span>
                    </span>
                  ))}
                </div>
                <div className='h-px bg-blue-100 my-3' />
                <div className='flex justify-between'>
                  <span className='text-neutral-500'>Services Total</span>
                  <span className='text-blue-700 font-bold'>₱{basketsTotal.toFixed(2)}</span>
                </div>
              </div>
            )}

            <NavButtons onNext={goNext} />
          </div>
        )}

        {step === 2 && (
          <div className='space-y-10'>
            <div>
              <SectionLabel>Step 02 — Weight & Pickup Details</SectionLabel>
              <Divider />
              <h2 className='leading-none text-blue-900 mb-4'
                style={{ fontSize: 'clamp(28px, 4vw, 52px)', fontWeight: 700, letterSpacing: '-0.03em' }}>
                Your Details.
              </h2>
              <p className='font-sans text-xs text-neutral-400'>
                Declare an estimated weight per basket — this is only checked against the 7kg-per-load limit
                and will be re-confirmed at the branch. It does not change your price.
              </p>
            </div>

            {baskets.map((b, idx) => (
              <div key={b.basketKey} className='border border-blue-200'>
                <div className='bg-blue-600 px-6 py-4 flex items-center justify-between relative overflow-hidden'>
                  <div className='absolute top-0 left-0 w-full h-full pointer-events-none'
                    style={{ background: 'radial-gradient(ellipse at top right, rgba(255,255,255,0.10) 0%, transparent 60%)' }} />
                  <div className='relative z-10'>
                    <span className='uppercase tracking-[0.35em] text-[10px] text-white/50 font-sans block mb-0.5'>Basket {idx + 1}</span>
                    <p className='text-white font-bold font-sans' style={{ letterSpacing: '-0.02em', fontSize: '18px' }}>{b.service.name}</p>
                  </div>
                  <span className='relative z-10 text-white font-bold font-sans text-sm'>₱{b.service.price.toFixed(2)}</span>
                </div>

                <div className='px-6 py-6'>
                  <SectionLabel>Estimated Weight <span className='text-red-400'>*</span></SectionLabel>
                  <p className='font-sans text-xs text-neutral-400 mb-3'>
                    Max 7kg per basket. If your load is heavier, split it into another basket in Step 1.
                  </p>
                  <div className='flex flex-wrap gap-2'>
                    {KG_OPTIONS.map(kg => (
                      <button key={kg} onClick={() => setBasketKg(b.basketKey, kg)}
                        className={`px-4 py-2 text-sm font-sans border transition-colors duration-200 ${
                          b.kg === kg ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-neutral-500 border-blue-100 hover:border-blue-400 hover:text-blue-700'
                        }`}
                        style={{ clipPath: 'polygon(0 0, calc(100% - 6px) 0, 100% 6px, 100% 100%, 0 100%)' }}>
                        {kg} kg{b.kg === kg && <span className='ml-1.5'>✓</span>}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ))}

            <div className='border border-blue-100 px-6 py-6 space-y-6'>
              <div>
                <SectionLabel>How will your laundry get to us?</SectionLabel>
                <div className='grid grid-cols-1 sm:grid-cols-2 gap-3'>
                  {[
                    { value: 'RIDER_PICKUP', label: 'Rider picks it up', desc: 'A rider collects your laundry at your address.' },
                    { value: 'SELF_DROPOFF', label: 'I will drop it off', desc: 'You bring your laundry to the branch at your chosen time.' },
                  ].map(opt => (
                    <button key={opt.value} type='button' onClick={() => setIntakeMethod(opt.value)}
                      className={`text-left px-5 py-4 border transition-colors duration-200 ${intakeMethod === opt.value ? 'bg-blue-50 border-blue-600' : 'bg-white border-blue-100 hover:border-blue-300'}`}>
                      <p className={`font-sans text-sm font-bold ${intakeMethod === opt.value ? 'text-blue-700' : 'text-neutral-600'}`}>{opt.label}{intakeMethod === opt.value && <span className='ml-2 text-blue-400'>✓</span>}</p>
                      <p className='font-sans text-xs text-neutral-400 mt-0.5'>{opt.desc}</p>
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <SectionLabel>How will you get your laundry back?</SectionLabel>
                <div className='grid grid-cols-1 sm:grid-cols-2 gap-3'>
                  {[
                    { value: 'DELIVERY', label: 'Deliver it to me', desc: 'A rider delivers your clean laundry to your address.' },
                    { value: 'SELF_PICKUP', label: 'I will pick it up', desc: 'You collect your clean laundry at the branch.' },
                  ].map(opt => (
                    <button key={opt.value} type='button' onClick={() => setFulfillmentMethod(opt.value)}
                      className={`text-left px-5 py-4 border transition-colors duration-200 ${fulfillmentMethod === opt.value ? 'bg-blue-50 border-blue-600' : 'bg-white border-blue-100 hover:border-blue-300'}`}>
                      <p className={`font-sans text-sm font-bold ${fulfillmentMethod === opt.value ? 'text-blue-700' : 'text-neutral-600'}`}>{opt.label}{fulfillmentMethod === opt.value && <span className='ml-2 text-blue-400'>✓</span>}</p>
                      <p className='font-sans text-xs text-neutral-400 mt-0.5'>{opt.desc}</p>
                    </button>
                  ))}
                </div>
              </div>

              {intakeMethod === 'RIDER_PICKUP' && (
                <div>
                  <SectionLabel>Pickup Address <span className='text-red-400'>*</span></SectionLabel>
                  <p className='font-sans text-xs text-neutral-400 mb-3'>One pickup address for all your baskets.</p>
                  <div className='space-y-2'>
                    {pickupFromRecord && pickupAddress.line1 ? (
                      <div className='flex items-center justify-between gap-3 border border-blue-200 bg-blue-50/60 px-4 py-3'>
                        <div>
                          <p className='font-sans text-[10px] uppercase tracking-widest text-blue-400'>From your record</p>
                          <p className='font-sans text-sm text-neutral-700'>{pickupAddress.line1}</p>
                        </div>
                        <button type='button'
                          onClick={() => { setPickupFromRecord(false); setPickupAddress(p => ({ line1: '', line2: p.line2 })) }}
                          className='font-sans text-xs uppercase tracking-widest font-bold text-blue-600 hover:text-blue-800'>
                          Change
                        </button>
                      </div>
                    ) : (
                      <AddressPicker
                        value={pickupAddress}
                        onSelect={loc => setPickupAddress(p => ({ ...p, ...loc }))}
                      />
                    )}
                    <input
                      type='text'
                      value={pickupAddress.line2}
                      onChange={e => setPickupAddress(p => ({ ...p, line2: sanitizeAddressLine2(e.target.value) }))}
                      placeholder='Unit / floor / landmark (optional)'
                      maxLength={MAX_ADDRESS_LINE2}
                      onDrop={e => e.preventDefault()}
                      className={inputCls}
                    />
                  </div>
                </div>
              )}

              {fulfillmentMethod === 'DELIVERY' && intakeMethod === 'RIDER_PICKUP' && (
                <div className='flex items-center gap-3'>
                  <input type='checkbox' id='sameAddress' checked={sameAddress}
                    onChange={e => setSameAddress(e.target.checked)} className='w-4 h-4 accent-blue-600' />
                  <label htmlFor='sameAddress' className='font-sans text-sm text-neutral-600'>
                    Delivery address is the same as pickup address
                  </label>
                </div>
              )}

              {fulfillmentMethod === 'DELIVERY' && (intakeMethod === 'SELF_DROPOFF' || !sameAddress) && (
                <div>
                  <SectionLabel>Delivery Address</SectionLabel>
                  <div className='space-y-2'>
                    <AddressPicker
                      value={deliveryAddress}
                      onSelect={loc => setDeliveryAddress(d => ({ ...d, ...loc }))}
                    />
                    <input
                      type='text'
                      value={deliveryAddress.line2}
                      onChange={e => setDeliveryAddress(d => ({ ...d, line2: sanitizeAddressLine2(e.target.value) }))}
                      placeholder='Unit / floor / landmark (optional)'
                      maxLength={MAX_ADDRESS_LINE2}
                      onDrop={e => e.preventDefault()}
                      className={inputCls}
                    />
                  </div>
                </div>
              )}

              <div>
                <SectionLabel>
                  Special Instructions — optional
                  <span className={`normal-case tracking-normal ml-2 font-normal ${
                    specialInstructions.length >= MAX_SPECIAL_INSTRUCTIONS
                      ? 'text-amber-500 font-semibold'
                      : 'text-neutral-300'
                  }`}>
                    ({specialInstructions.length}/{MAX_SPECIAL_INSTRUCTIONS})
                  </span>
                </SectionLabel>
                <textarea
                  value={specialInstructions}
                  onChange={e => setSpecialInstructions(sanitizeInstructions(e.target.value))}
                  rows={3}
                  maxLength={MAX_SPECIAL_INSTRUCTIONS}
                  onDrop={e => e.preventDefault()}
                  placeholder='e.g. Handle with care, separate whites...'
                  className={inputCls + ' resize-none'}
                />
              </div>
            </div>

            <PriceBreakdown />
            <NavButtons backStep={1} onNext={goNext} />
          </div>
        )}

        {step === 3 && (
          <div className='space-y-8'>
            <div>
              <SectionLabel>Step 03 — Optional Add-ons</SectionLabel>
              <Divider />
              <h2 className='leading-none text-blue-900 mb-2'
                style={{ fontSize: 'clamp(28px, 4vw, 52px)', fontWeight: 700, letterSpacing: '-0.03em' }}>
                Add-ons.
              </h2>
              <p className='font-sans text-sm text-neutral-400 mb-6'>
                {baskets.some(b => b.service.name.toLowerCase().includes('diy'))
                  ? 'Forgot to bring your own supplies? Buy them here.'
                  : 'Add extra detergents, conditioners, or other products.'}
                {' '}
                <span className='text-neutral-300'>Max 3 per product. Skip if you don't need any.</span>
              </p>
            </div>

            {baskets.length === 0 ? (
              <p className='font-sans text-sm text-neutral-400 py-6'>No baskets selected yet. Go back to Step 1 to add a service.</p>
            ) : productsList.length === 0 ? (
              <p className='font-sans text-sm text-neutral-400 py-6'>No add-on products available at this time.</p>
            ) : (
              baskets.map((basket, basketIdx) => (
                <div key={basket.basketKey} className='border border-blue-200'>
                  <div className='bg-blue-600 px-6 py-4 relative overflow-hidden'>
                    <div className='absolute top-0 left-0 w-full h-full pointer-events-none'
                      style={{ background: 'radial-gradient(ellipse at top right, rgba(255,255,255,0.10) 0%, transparent 60%)' }} />
                    <div className='relative z-10'>
                      <span className='uppercase tracking-[0.35em] text-[10px] text-white/50 font-sans block mb-0.5'>Basket {basketIdx + 1}</span>
                      <p className='text-white font-bold font-sans' style={{ letterSpacing: '-0.02em', fontSize: '16px' }}>{basket.service.name}</p>
                    </div>
                  </div>
                  <div className='px-6 py-5 space-y-5'>
                    {Object.entries(productsByCategory).map(([cat, products]) => (
                      <div key={cat}>
                        <SectionLabel>{CATEGORY_LABELS[cat] || cat}</SectionLabel>
                        <div className='grid grid-cols-1 sm:grid-cols-2 gap-3'>
                          {products.map(product => {
                            const key     = `${basket.basketKey}:${product.id}`
                            const qty     = addOnQty[key] || 0
                            const isAdded = qty > 0
                            const atMax   = qty >= MAX_QTY_PER_PRODUCT
                            return (
                              <div key={product.id}
                                className={`flex items-center gap-4 p-4 border transition-colors duration-200 ${isAdded ? 'bg-blue-50 border-blue-400' : 'bg-white border-blue-100 hover:bg-blue-50/40'}`}>
                                {product.image
                                  ? <img src={product.image} alt={product.name} className='w-12 h-12 object-cover flex-shrink-0' />
                                  : <div className='w-12 h-12 bg-blue-100 flex items-center justify-center flex-shrink-0'>
                                      <span className='text-blue-400 font-bold font-sans'>{product.name[0]?.toUpperCase()}</span>
                                    </div>
                                }
                                <div className='flex-1 min-w-0'>
                                  <p className='font-sans text-sm font-semibold text-neutral-700 truncate'>{product.name}</p>
                                  <p className='font-sans text-xs text-blue-600 font-bold'>₱{product.price.toFixed(2)}</p>
                                  {product.description && <p className='font-sans text-xs text-neutral-400 truncate'>{product.description}</p>}
                                </div>
                                <div className='flex items-center gap-2 flex-shrink-0'>
                                  <button onClick={() => decrementQty(basket.basketKey, product.id)} disabled={qty === 0}
                                    className={`w-7 h-7 font-sans font-bold text-sm flex items-center justify-center border transition-colors ${
                                      qty > 0 ? 'border-blue-600 text-blue-600 hover:bg-blue-600 hover:text-white' : 'border-blue-100 text-blue-200 cursor-not-allowed'
                                    }`}>−</button>
                                  <input type='number' value={qty} onChange={e => setQty(basket.basketKey, product.id, e.target.value)}
                                    className='w-8 text-center font-sans text-sm font-semibold border border-blue-100 focus:outline-none focus:border-blue-400 py-0.5'
                                    min='0' max={MAX_QTY_PER_PRODUCT} />
                                  <button onClick={() => incrementQty(basket.basketKey, product.id)} disabled={atMax}
                                    className={`w-7 h-7 font-sans font-bold text-sm flex items-center justify-center border transition-colors ${
                                      atMax ? 'border-blue-100 text-blue-200 cursor-not-allowed' : 'border-blue-600 text-blue-600 hover:bg-blue-600 hover:text-white'
                                    }`}>+</button>
                                </div>
                              </div>
                            )
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))
            )}

            {selectedAddOns.length > 0 && (
              <div className='border border-blue-100 bg-blue-50/40 px-6 py-5'>
                <SectionLabel>Selected Add-ons</SectionLabel>
                <div className='font-sans text-sm space-y-1.5'>
                  {selectedAddOns.map((a, i) => (
                    <div key={`${a.basketIndex}-${a.productId}-${i}`} className='flex justify-between text-neutral-600'>
                      <span>Basket {a.basketIndex + 1} — {a.name} × {a.quantity}</span>
                      <span className='font-medium'>₱{(a.price * a.quantity).toFixed(2)}</span>
                    </div>
                  ))}
                  <div className='h-px bg-blue-200 my-1' />
                  <div className='flex justify-between text-blue-700 font-bold'>
                    <span>Add-ons Total</span><span>₱{addOnsTotal.toFixed(2)}</span>
                  </div>
                </div>
              </div>
            )}

            <NavButtons backStep={2} onNext={goNext} nextLabel={selectedAddOns.length > 0 ? 'Next →' : 'Skip →'} />
          </div>
        )}

        {step === 4 && (
          <div className='space-y-8'>
            <div>
              <SectionLabel>Step 04 — Schedule & Confirm</SectionLabel>
              <Divider />
              <h2 className='leading-none text-blue-900 mb-8'
                style={{ fontSize: 'clamp(28px, 4vw, 52px)', fontWeight: 700, letterSpacing: '-0.03em' }}>
                Confirm Booking.
              </h2>
            </div>

            <div className='grid grid-cols-1 sm:grid-cols-2 gap-6'>
              <div>
                <SectionLabel>{intakeMethod === 'SELF_DROPOFF' ? 'Drop-off' : 'Pickup'} Date <span className='text-red-400'>*</span></SectionLabel>
                <input type='date' value={selectedDate}
                  onChange={e => {
                    const val = e.target.value
                    if (isPastDate(val)) { toast.error('That date has already passed.'); return }
                    if (val > getMaxDate()) {
                      toast.error(`Bookings can only be made up to ${MAX_ADVANCE_DAYS} days in advance.`)
                      return
                    }
                    setSelectedDate(val)
                  }}
                  min={getMinDate()} max={getMaxDate()} className={inputCls} />
                <p className='font-sans text-xs text-neutral-400 mt-1'>
                  Available within {MAX_ADVANCE_DAYS} days from today.
                </p>
              </div>
              <div>
                <SectionLabel>{intakeMethod === 'SELF_DROPOFF' ? 'Drop-off' : 'Pickup'} Time <span className='text-red-400'>*</span> — 8:00 AM to 4:00 PM</SectionLabel>
                {!selectedDate ? (
                  <p className='font-sans text-xs text-neutral-400 py-3'>Please select a date first.</p>
                ) : availableSlots.length === 0 ? (
                  <div className='border border-amber-200 bg-amber-50 px-4 py-3 font-sans text-xs text-amber-600'>
                    No more available slots for today. Please select a different date.
                  </div>
                ) : (
                  <div className='flex flex-wrap gap-2'>
                    {availableSlots.map(slot => {
                      const full     = isSlotFull(selectedDate, slot)
                      const isChosen = selectedTime === slot
                      const [h, m]   = slot.split(':').map(Number)
                      const suffix   = h >= 12 ? 'PM' : 'AM'
                      const display  = `${h > 12 ? h - 12 : h === 0 ? 12 : h}:${m === 0 ? '00' : m} ${suffix}`
                      return (
                        <button key={slot} disabled={full} onClick={() => setSelectedTime(slot)}
                          className={`px-4 py-2 font-sans text-xs border transition-colors duration-200 ${
                            full    ? 'border-neutral-100 text-neutral-300 bg-neutral-50 cursor-not-allowed line-through'
                            : isChosen ? 'bg-blue-600 text-white border-blue-600'
                            : 'bg-white text-neutral-600 border-blue-100 hover:border-blue-400 hover:text-blue-700'
                          }`}
                          style={{ clipPath: 'polygon(0 0, calc(100% - 5px) 0, 100% 5px, 100% 100%, 0 100%)' }}>
                          {display}{full && <span className='ml-1 text-[9px]'>Full</span>}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            </div>

            <div>
              <SectionLabel>Payment Method <span className='text-red-400'>*</span></SectionLabel>
              <p className='font-sans text-xs text-neutral-400 mb-4'>
                Cash, GCash, PayMaya, InstaPay, or BDO — final amount is confirmed after weighing at the branch.
              </p>
              <div className='grid grid-cols-1 sm:grid-cols-2 gap-3'>
                {PAYMENT_METHODS.map(opt => (
                  <button key={opt.value} onClick={() => setPreferredPaymentMethod(opt.value)}
                    className={`text-left px-5 py-4 border transition-colors duration-200 flex items-start gap-4 ${
                      preferredPaymentMethod === opt.value ? 'bg-blue-50 border-blue-600' : 'bg-white border-blue-100 hover:border-blue-300'
                    }`}
                    style={{ clipPath: 'polygon(0 0, calc(100% - 10px) 0, 100% 10px, 100% 100%, 0 100%)' }}>
                    <div>
                      <p className={`font-sans text-sm font-bold ${preferredPaymentMethod === opt.value ? 'text-blue-700' : 'text-neutral-600'}`}>
                        {opt.label}{preferredPaymentMethod === opt.value && <span className='ml-2 text-blue-400'>✓</span>}
                      </p>
                      <p className='font-sans text-xs text-neutral-400 mt-0.5'>{opt.desc}</p>
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {luckySpin && (
              <div className='flex items-center gap-4 border border-purple-200 bg-purple-50/60 px-5 py-4 mb-4'>
                <div className='flex-1 font-sans text-sm'>
                  <p className='font-bold text-purple-700'>
                    Lucky Wheel prize applied — ₱50 OFF</p>
                  <p className='text-purple-600 text-xs'>
                    This will be used on this booking.
                  </p>
                </div>
              </div>
            )}

            <div>
              {(autoPromo || promoResult) && <SectionLabel>Promo Code — optional</SectionLabel>}
              {autoPromo ? (
                <div className='flex items-center gap-4 border border-green-200 bg-green-50/60 px-5 py-4'>
                  <div className='flex-1 font-sans text-sm'>
                    <p className='font-bold text-green-700'> {autoPromo.tier} stamp reward applied — {autoPromo.code}</p>
                    <p className='text-green-600 text-xs'>
                      You save {currencySymbol}{autoPromoDiscount.toFixed(2)}
                      {autoPromo.discountType === 'percent' && ` (${autoPromo.discountValue}% off)`}
                    </p>
                  </div>
                </div>
              ) : promoResult ? (
                <div className='flex items-center gap-4 border border-green-200 bg-green-50/60 px-5 py-4'>
                  <div className='flex-1 font-sans text-sm'>
                    <p className='font-bold text-green-700'>{promoResult.code} applied</p>
                    <p className='text-green-600 text-xs'>
                      You saved {currencySymbol}{promoResult.discountAmount.toFixed(2)}
                      {promoResult.discountType === 'percent' && ` (${promoResult.discountValue}% off)`}
                    </p>
                  </div>
                  <button onClick={removePromo}
                    className='font-sans text-xs text-neutral-400 hover:text-red-500 transition-colors uppercase tracking-widest'>
                    Remove
                  </button>
                </div>
              ) : null}

              {/* DISABLED (re-enable next sem): manual promo code input. */}
            </div>

            {selectedDate && selectedTime && !isSlotFull(selectedDate, selectedTime) && (
              <div className='border border-blue-100'>
                <div className='bg-blue-600 px-6 py-4 relative overflow-hidden'>
                  <div className='absolute top-0 left-0 w-full h-full pointer-events-none'
                    style={{ background: 'radial-gradient(ellipse at top right, rgba(255,255,255,0.12) 0%, transparent 60%)' }} />
                  <span className='uppercase tracking-[0.35em] text-[10px] text-white/50 font-sans relative z-10 block mb-1'>Booking Summary</span>
                  <p className='text-white font-bold relative z-10' style={{ letterSpacing: '-0.02em', fontSize: '18px' }}>
                    {new Date(selectedDate).toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })} · {selectedTime}
                  </p>
                </div>
                <div className='px-6 py-5 space-y-5'>
                  {baskets.map((b, idx) => (
                    <div key={b.basketKey} className='border border-blue-50 bg-blue-50/40 px-4 py-3'>
                      <p className='font-sans text-xs font-bold text-blue-600 uppercase tracking-wider mb-2'>
                        Basket {idx + 1} — {b.service.name}
                      </p>
                      <div className='font-sans text-xs text-neutral-500'>
                        {b.kg && <p>Declared weight: {b.kg}kg</p>}
                      </div>
                    </div>
                  ))}
                  <div className='font-sans text-sm space-y-2 text-neutral-600'>
                    {selectedAddOns.length > 0 && (
                      <div>
                        <span className='text-neutral-400 uppercase tracking-widest text-[10px]'>Add-ons</span>
                        <p className='mt-0.5'>{selectedAddOns.map(a => `${a.name} ×${a.quantity} (Basket ${a.basketIndex + 1})`).join(', ')}</p>
                      </div>
                    )}
                    {specialInstructions && (
                      <div>
                        <span className='text-neutral-400 uppercase tracking-widest text-[10px]'>Notes</span>
                        <p className='mt-0.5'>{specialInstructions}</p>
                      </div>
                    )}
                    <div>
                      <span className='text-neutral-400 uppercase tracking-widest text-[10px]'>{intakeMethod === 'SELF_DROPOFF' ? 'Drop-off' : 'Pickup'}</span>
                      <p className='mt-0.5'>
                        {intakeMethod === 'SELF_DROPOFF'
                          ? 'You will bring your laundry to the branch'
                          : `${pickupAddress.line1}${pickupAddress.line2 ? ', ' + pickupAddress.line2 : ''}`}
                      </p>
                    </div>
                    {fulfillmentMethod === 'DELIVERY' && (intakeMethod === 'SELF_DROPOFF' || !sameAddress) && (
                      <div>
                        <span className='text-neutral-400 uppercase tracking-widest text-[10px]'>Delivery</span>
                        <p className='mt-0.5'>{deliveryAddress.line1}{deliveryAddress.line2 ? ', ' + deliveryAddress.line2 : ''}</p>
                      </div>
                    )}
                    {fulfillmentMethod === 'SELF_PICKUP' && (
                      <div>
                        <span className='text-neutral-400 uppercase tracking-widest text-[10px]'>Pick-up</span>
                        <p className='mt-0.5'>You will collect your laundry at the branch</p>
                      </div>
                    )}
                    <div>
                      <span className='text-neutral-400 uppercase tracking-widest text-[10px]'>Payment</span>
                      <p className='mt-0.5 font-semibold text-blue-700'>
                        {PAYMENT_METHODS.find(m => m.value === preferredPaymentMethod)?.label}
                      </p>
                    </div>
                  </div>
                </div>
                <div className='px-6 pb-6'><PriceBreakdown /></div>
              </div>
            )}

            <NavButtons
              backStep={3}
              onNext={bookAppointment}
              nextLabel='Confirm Booking'
              disabled={!selectedDate || !selectedTime || isSlotFull(selectedDate, selectedTime)}
            />
          </div>
        )}
      </div>

      {/* Single-branch: related branches hidden
      <RelatedBranches branchid={branchid} speciality={branchInfo.speciality?.[0]} />
      */}

    </div>
  )
}

export default Appointment