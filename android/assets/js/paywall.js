/**
 * SmarterTV - Ads & Pro Membership Manager
 * Displays 5 to 10 minutes of clean, uninterrupted viewing.
 * Afterwards, non-intrusively shows a side ad bar shrinking the main view
 * WITHOUT ever pausing or cutting off video/audio playback!
 */

const PaywallManager = (() => {
  // Configurable clean preview time: 300s (5 min) or 600s (10 min)
  const CLEAN_PREVIEW_SECONDS = 300; 

  const STORAGE_KEYS = {
    DEVICE_ID: "smartertv_device_id",
    IS_PRO: "smartertv_is_pro",
    SECONDS_LEFT: "smartertv_clean_seconds_left",
    PRO_KEY: "smartertv_pro_key",
    PLAN_NAME: "smartertv_plan_name",
    EXPIRES_AT: "smartertv_expires_at",
    AFFILIATE_CACHE: "smartertv_affiliate_ads_cache",
  };

  let checkoutBaseUrl = "https://iptv.keopstore.online/#pricing";
  const AFFILIATE_FEED_URL = "https://iptv.keopstore.online/data/affiliate-ads.json";

  let deviceId = "";
  let isPro = false;
  let secondsRemaining = CLEAN_PREVIEW_SECONDS;
  let timerInterval = null;
  let adRotateInterval = null;
  let isAdSidebarActive = false;
  let licensePollingInterval = null;

  // Fallback catalog used offline; overridden dynamically by /data/affiliate-ads.json
  const DEFAULT_AFFILIATE_ADS = [
    {
      id: "fire-tv-4k",
      action: "external",
      store: "Amazon Afiliado",
      badge: "TOP TV",
      title: "Streaming Stick 4K para tu Pantalla",
      desc: "Convierte cualquier televisor en Smart TV fluida con Android / Google TV y control por voz.",
      priceTag: "Ver oferta en Amazon",
      cta: "Ver producto →",
      url: "https://www.amazon.com.mx/s?k=fire+tv+stick+4k",
      icon: "📺",
      color: "linear-gradient(135deg, #9a3412, #ea580c)",
    },
    {
      id: "airmouse-teclado",
      action: "external",
      store: "Mercado Libre",
      badge: "IDEAL APK",
      title: "Control AirMouse + Teclado Inalámbrico",
      desc: "Busca canales y escribe contraseñas en segundos en tu TV Box o Smart TV.",
      priceTag: "Desde $249 MXN aprox.",
      cta: "Ver en Mercado Libre →",
      url: "https://listado.mercadolibre.com.mx/control-air-mouse-teclado",
      icon: "🎮",
      color: "linear-gradient(135deg, #065f46, #10b981)",
    },
    {
      id: "keopstore-equipos",
      action: "external",
      store: "KeopStore Oficial",
      badge: "GARANTÍA",
      title: "PCs, Mini PCs y Software a Medida",
      desc: "Estaciones de trabajo probadas 24h, punto de venta offline y generador QR gratis.",
      priceTag: "Envíos a todo México",
      cta: "Visitar KeopStore →",
      url: "https://www.keopstore.online/#computadoras",
      icon: "🖥️",
      color: "linear-gradient(135deg, #c2410c, #f59e0b)",
    },
    {
      id: "hdmi-21-cable",
      action: "external",
      store: "Amazon Afiliado",
      badge: "4K / 120Hz",
      title: "Cable HDMI 2.1 Ultra High Speed",
      desc: "Evita parpadeos y cortes de video 4K HDR entre tu TV Box o PC y la pantalla.",
      priceTag: "Ver precio hoy",
      cta: "Ver en Amazon →",
      url: "https://www.amazon.com.mx/s?k=cable+hdmi+2.1+4k",
      icon: "⚡",
      color: "linear-gradient(135deg, #1e3a8a, #0284c7)",
    },
    {
      id: "smartertv-pro",
      action: "pro",
      store: "SmarterTV PRO",
      badge: "SIN ANUNCIOS",
      title: "Desbloquea Pantalla Completa 100%",
      desc: "Quita esta barra lateral para siempre o por mes y disfruta tus canales en pantalla completa.",
      priceTag: "Desde $49 MXN",
      cta: "💎 Activar PRO ahora",
      url: "https://iptv.keopstore.online/#pricing",
      icon: "💎",
      color: "linear-gradient(135deg, #b45309, #f59e0b)",
    },
  ];
  let affiliateAds = loadCachedAffiliateAds();
  let currentAdIndex = 0;

  function escapeAdHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function sanitizeExternalUrl(url) {
    const raw = String(url || "").trim();
    return /^https?:\/\//i.test(raw) ? raw : "https://www.keopstore.online/";
  }

  function normalizeAdList(list) {
    if (!Array.isArray(list) || !list.length) return DEFAULT_AFFILIATE_ADS.slice();
    const valid = list.filter((item) => item && item.title && (item.url || item.action === "pro"));
    return valid.length ? valid : DEFAULT_AFFILIATE_ADS.slice();
  }

  function loadCachedAffiliateAds() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.AFFILIATE_CACHE);
      if (raw) {
        const parsed = JSON.parse(raw);
        return normalizeAdList(parsed);
      }
    } catch (_) {}
    return DEFAULT_AFFILIATE_ADS.slice();
  }

  async function refreshAffiliateAdsOnline() {
    if (isPro) return;
    try {
      const res = await fetch(AFFILIATE_FEED_URL, { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      const nextList = normalizeAdList(data && data.ads);
      affiliateAds = nextList;
      localStorage.setItem(STORAGE_KEYS.AFFILIATE_CACHE, JSON.stringify(nextList));
      if (currentAdIndex >= affiliateAds.length) currentAdIndex = 0;
      if (isAdSidebarActive) renderCurrentAd();
    } catch (_) {
      // Keep cached/fallback ads offline
    }
  }

  function init() {
    deviceId = localStorage.getItem(STORAGE_KEYS.DEVICE_ID);
    if (!deviceId) {
      deviceId = "TV-" + Math.random().toString(36).substring(2, 9).toUpperCase();
      localStorage.setItem(STORAGE_KEYS.DEVICE_ID, deviceId);
    }

    isPro = localStorage.getItem(STORAGE_KEYS.IS_PRO) === "true";

    // Clean up any temporary demo/test unlock so users must activate with real code
    const currentKey = localStorage.getItem(STORAGE_KEYS.PRO_KEY);
    if (currentKey === "DEMO-PRO" || currentKey === "DEMO" || currentKey === "ACTIVATED") {
      isPro = false;
      localStorage.removeItem(STORAGE_KEYS.IS_PRO);
      localStorage.removeItem(STORAGE_KEYS.PRO_KEY);
      localStorage.removeItem(STORAGE_KEYS.PLAN_NAME);
      localStorage.removeItem(STORAGE_KEYS.EXPIRES_AT);
    }

    // Verify expiration if active
    if (isPro) {
      const exp = localStorage.getItem(STORAGE_KEYS.EXPIRES_AT);
      if (exp && exp !== "PERMANENTE") {
        const expTime = new Date(exp + "T23:59:59").getTime();
        if (!isNaN(expTime) && Date.now() > expTime) {
          // Trial period or subscription expired!
          isPro = false;
          localStorage.removeItem(STORAGE_KEYS.IS_PRO);
          secondsRemaining = 0;
          localStorage.setItem(STORAGE_KEYS.SECONDS_LEFT, "0");
        }
      }
    }

    const saved = localStorage.getItem(STORAGE_KEYS.SECONDS_LEFT);
    if (saved !== null) {
      secondsRemaining = parseInt(saved, 10);
      if (isNaN(secondsRemaining)) secondsRemaining = CLEAN_PREVIEW_SECONDS;
    }

    updateHeaderBadge();
    bindProModalEvents();

    if (isPro) {
      document.body.classList.add("user-is-pro");
      document.body.classList.remove("ads-sidebar-active");
    } else {
      document.body.classList.remove("user-is-pro");
      // If clean preview time already expired in a previous session, show ad sidebar smoothly
      if (secondsRemaining <= 0) {
        showAdSidebar();
      }
    }

    syncVideoControls();

    // Verify online license status & refresh affiliate catalog in background
    if (!isPro) {
      checkLicenseStatusOnline();
      refreshAffiliateAdsOnline();
    }
  }

  function syncVideoControls() {
    const video = document.getElementById("videoPlayer");
    if (!video) return;
    if (isPro) {
      video.removeAttribute("controlsList");
    } else {
      // In Free Mode: prevent native fullscreen bypass so ads cannot be hidden!
      video.setAttribute("controlsList", "nofullscreen nodownload noplaybackrate");
    }
  }

  function startTrialTimer() {
    if (isPro) return;
    if (timerInterval) clearInterval(timerInterval);

    if (secondsRemaining <= 0) {
      showAdSidebar();
      return;
    }

    timerInterval = setInterval(() => {
      if (isPro) {
        clearInterval(timerInterval);
        return;
      }

      secondsRemaining--;
      localStorage.setItem(STORAGE_KEYS.SECONDS_LEFT, secondsRemaining.toString());
      updateHeaderBadge();

      if (secondsRemaining <= 0) {
        clearInterval(timerInterval);
        showAdSidebar();
      }
    }, 1000);
  }

  function pauseTrialTimer() {
    if (timerInterval) {
      clearInterval(timerInterval);
      timerInterval = null;
    }
  }

  function updateHeaderBadge() {
    const badge = document.getElementById("trialBadge");
    if (!badge) return;

    if (isPro) {
      const plan = localStorage.getItem(STORAGE_KEYS.PLAN_NAME) || "PRO";
      const exp = localStorage.getItem(STORAGE_KEYS.EXPIRES_AT);
      let label = "💎 PRO ACTIVADO";
      if (exp === "PERMANENTE") {
        label = "💎 PRO PERMANENTE";
      } else if (exp) {
        label = `💎 PRO (${exp})`;
      }

      badge.className = "trial-badge is-pro";
      badge.innerHTML = `<span class="pulse-dot"></span> ${label}`;
      badge.onclick = () => alert(`¡Membresía SmarterTV PRO Activa!\nPlan: ${plan}\nVencimiento: ${exp || "Ilimitado / Permanente"}`);
      return;
    }

    if (secondsRemaining > 0) {
      const mins = Math.floor(secondsRemaining / 60);
      const secs = secondsRemaining % 60;
      const fmt = `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
      badge.className = "trial-badge";
      badge.innerHTML = `<span class="pulse-dot"></span> Sin anuncios: ${fmt}`;
      badge.onclick = openProModal;
    } else {
      badge.className = "trial-badge";
      badge.style.borderColor = "#f59e0b";
      badge.innerHTML = `<span class="pulse-dot" style="background:#f59e0b;"></span> 💎 Quitar Anuncios`;
      badge.onclick = openProModal;
    }
  }

  /* ================= Side Ad Bar Logic ================= */
  function showAdSidebar() {
    if (isPro) return;
    isAdSidebarActive = true;

    // Smoothly shrink main video and content to make room for side ads
    document.body.classList.add("ads-sidebar-active");
    updateHeaderBadge();

    // Start automatic affiliate product rotator (every 25 seconds)
    renderCurrentAd();
    if (adRotateInterval) clearInterval(adRotateInterval);
    adRotateInterval = setInterval(() => {
      currentAdIndex = (currentAdIndex + 1) % affiliateAds.length;
      renderCurrentAd();
    }, 25000);
  }

  function hideAdSidebar() {
    isAdSidebarActive = false;
    document.body.classList.remove("ads-sidebar-active");
    if (adRotateInterval) {
      clearInterval(adRotateInterval);
      adRotateInterval = null;
    }
  }

  function openExternalLink(url) {
    const safeUrl = sanitizeExternalUrl(url);
    if (window.AndroidBridge && window.AndroidBridge.openExternalUrl) {
      window.AndroidBridge.openExternalUrl(safeUrl);
    } else {
      window.open(safeUrl, "_blank", "noopener");
    }
  }

  function openAdTarget(ad) {
    if (!ad) return;
    if (ad.action === "pro") {
      openProModal();
      return;
    }
    openExternalLink(ad.url);
  }

  function nextAd() {
    if (!affiliateAds.length) return;
    currentAdIndex = (currentAdIndex + 1) % affiliateAds.length;
    renderCurrentAd();
  }

  function renderCurrentAd() {
    const slot = document.getElementById("adRotatorSlot");
    if (!slot || !affiliateAds.length) return;

    const ad = affiliateAds[currentAdIndex % affiliateAds.length];
    const targetUrl = ad.action === "pro"
      ? `${checkoutBaseUrl}?device=${encodeURIComponent(deviceId)}`
      : sanitizeExternalUrl(ad.url);

    const visualMarkup = ad.imageUrl
      ? `<img src="${escapeAdHtml(sanitizeExternalUrl(ad.imageUrl))}" alt="${escapeAdHtml(ad.title)}" loading="lazy">`
      : `<span style="font-size: 2.6rem;">${escapeAdHtml(ad.icon || "🛒")}</span>`;

    slot.style.opacity = "0";
    setTimeout(() => {
      slot.innerHTML = `
        <div class="ad-card">
          <div class="ad-image-slot" style="background: ${escapeAdHtml(ad.color || "linear-gradient(135deg, #9a3412, #ea580c)")};">
            <div class="ad-badges-row">
              <span class="ad-store-pill">${escapeAdHtml(ad.store || "Oferta")}</span>
              ${ad.badge ? `<span class="ad-highlight-pill">${escapeAdHtml(ad.badge)}</span>` : ""}
            </div>
            ${visualMarkup}
          </div>
          <div class="ad-details">
            <div class="ad-title">${escapeAdHtml(ad.title)}</div>
            <div class="ad-text">${escapeAdHtml(ad.desc)}</div>
            ${ad.priceTag ? `<span class="ad-price-chip">${escapeAdHtml(ad.priceTag)}</span>` : ""}
            <button type="button" class="ad-cta-btn" id="adCtaBtn">${escapeAdHtml(ad.cta || "Ver oferta →")}</button>
          </div>
        </div>

        <div class="ad-qr-strip">
          <div class="ad-qr-box" id="adQrContainer"></div>
          <div class="ad-qr-caption">
            <strong>Escanea con tu celular</strong>
            <span>${ad.action === "pro" ? "Activa tu TV al instante" : "Abre esta oferta directo en tu teléfono"}</span>
          </div>
        </div>

        <div class="ad-nav-row">
          <span class="ad-counter">${currentAdIndex + 1} / ${affiliateAds.length}</span>
          <button type="button" class="ad-next-btn" id="adNextBtn">Siguiente oferta ›</button>
        </div>
      `;

      const ctaBtn = document.getElementById("adCtaBtn");
      if (ctaBtn) {
        ctaBtn.onclick = () => openAdTarget(ad);
      }

      const nextBtn = document.getElementById("adNextBtn");
      if (nextBtn) {
        nextBtn.onclick = () => {
          nextAd();
          if (adRotateInterval) {
            clearInterval(adRotateInterval);
            adRotateInterval = setInterval(() => {
              currentAdIndex = (currentAdIndex + 1) % affiliateAds.length;
              renderCurrentAd();
            }, 25000);
          }
        };
      }

      const qrEl = document.getElementById("adQrContainer");
      if (qrEl && window.QRCode) {
        qrEl.innerHTML = "";
        new window.QRCode(qrEl, {
          text: targetUrl,
          width: 70,
          height: 70,
          colorDark: "#0c0f17",
          colorLight: "#ffffff",
          correctLevel: window.QRCode.CorrectLevel.M,
        });
      }

      slot.style.opacity = "1";
    }, 180);
  }

  /* ================= Online Automatic Activation & Polling ================= */
  async function checkLicenseStatusOnline() {
    if (isPro) return;
    try {
      const res = await fetch(`https://iptv.keopstore.online/api/check-license?device=${encodeURIComponent(deviceId)}`, {
        cache: "no-store",
      });
      if (res.ok) {
        const data = await res.json();
        if (data && data.isPro) {
          stopLicensePolling();
          activatePro("MP-AUTO-" + (data.plan || "ONLINE"), data.plan || "PRO", data.expires || "PERMANENTE");
          showTvNotification("🎉 ¡Membresía SmarterTV PRO activada automáticamente!");
        }
      }
    } catch (_) {
      // Ignore network hiccups on TV
    }
  }

  function startLicensePolling() {
    stopLicensePolling();
    // Poll every 3.5 seconds while QR modal is active
    licensePollingInterval = setInterval(() => {
      checkLicenseStatusOnline();
    }, 3500);
  }

  function stopLicensePolling() {
    if (licensePollingInterval) {
      clearInterval(licensePollingInterval);
      licensePollingInterval = null;
    }
  }

  function showTvNotification(msg) {
    let toast = document.getElementById("tvProToast");
    if (!toast) {
      toast = document.createElement("div");
      toast.id = "tvProToast";
      toast.style.position = "fixed";
      toast.style.top = "30px";
      toast.style.left = "50%";
      toast.style.transform = "translateX(-50%)";
      toast.style.background = "linear-gradient(135deg, #10b981, #059669)";
      toast.style.color = "#ffffff";
      toast.style.padding = "16px 28px";
      toast.style.borderRadius = "16px";
      toast.style.fontSize = "1.2rem";
      toast.style.fontWeight = "800";
      toast.style.boxShadow = "0 20px 40px rgba(0,0,0,0.8), 0 0 30px rgba(16,185,129,0.5)";
      toast.style.zIndex = "999999";
      toast.style.transition = "all 0.4s ease";
      document.body.appendChild(toast);
    }
    toast.textContent = msg;
    toast.style.display = "block";
    toast.style.opacity = "1";
    setTimeout(() => {
      toast.style.opacity = "0";
      setTimeout(() => { toast.style.display = "none"; }, 500);
    }, 6000);
  }

  /* ================= Pro Upgrade Modal ================= */
  function openProModal() {
    const modal = document.getElementById("proUpgradeModal");
    if (!modal) return;

    const checkoutUrl = `${checkoutBaseUrl}?device=${encodeURIComponent(deviceId)}`;
    modal.style.display = "flex";

    // Dynamic direct payment button for mobile users
    const payBtn = document.getElementById("proDirectPayBtn");
    if (payBtn) {
      payBtn.onclick = (e) => {
        e.preventDefault();
        if (window.AndroidBridge && window.AndroidBridge.openExternalUrl) {
          window.AndroidBridge.openExternalUrl(checkoutUrl);
        } else {
          window.open(checkoutUrl, "_blank");
        }
      };
    }

    // Generate dynamic QR Code (compact 95px for TVs / TV boxes)
    const qrTarget = document.getElementById("proQrContainer");
    if (qrTarget && window.QRCode) {
      qrTarget.innerHTML = "";
      new window.QRCode(qrTarget, {
        text: checkoutUrl,
        width: 95,
        height: 95,
        colorDark: "#0c0f17",
        colorLight: "#ffffff",
        correctLevel: window.QRCode.CorrectLevel.M,
      });
    }

    const deviceEl = document.getElementById("proDeviceIdText");
    if (deviceEl) deviceEl.textContent = deviceId;

    // Start background auto-activation listener while QR is displayed
    startLicensePolling();
  }

  function closeProModal() {
    stopLicensePolling();
    const modal = document.getElementById("proUpgradeModal");
    if (modal) modal.style.display = "none";
  }

  function bindProModalEvents() {
    const closeBtn = document.getElementById("closeProModalBtn");
    if (closeBtn) closeBtn.onclick = closeProModal;

    const closeIconBtn = document.getElementById("closeProModalIconBtn");
    if (closeIconBtn) closeIconBtn.onclick = closeProModal;

    const removeAdsBtn = document.getElementById("removeAdsBtn");
    if (removeAdsBtn) removeAdsBtn.onclick = openProModal;

    const unlockBtn = document.getElementById("unlockProBtn");
    if (unlockBtn) unlockBtn.onclick = handleManualUnlock;
  }

  async function handleManualUnlock() {
    const input = document.getElementById("manualProCode");
    const code = input ? input.value.trim().toUpperCase() : "";

    if (!code) {
      alert("Por favor escribe tu código de activación.");
      return;
    }

    // 1. Intentar validar código en el servidor online
    try {
      const res = await fetch(`https://iptv.keopstore.online/api/license?code=${encodeURIComponent(code)}&device=${encodeURIComponent(deviceId)}`, {
        cache: "no-store",
      });
      if (res.ok) {
        const data = await res.json();
        if (data && data.isPro) {
          activatePro(code, data.plan, data.expires);
          const expText = data.expires === "PERMANENTE" ? "De por vida (Sin vencimiento)" : `Válido hasta: ${data.expires}`;
          alert(`🎉 ¡SmarterTV PRO Activado con Éxito!\n\nPlan: ${data.plan || "PRO"}\n${expText}\n\nLos anuncios han sido eliminados por completo.`);
          return;
        }
      }
    } catch (_) {
      // Si la tele no tiene internet en ese segundo, usa el decodificador local
    }

    // 2. Decodificador local por prefijo oficial (Códigos generados por el administrador)
    let plan = "SmarterTV PRO";
    let expires = "PERMANENTE";
    const now = new Date();

    if (code.startsWith("DEMO1-") || code === "1DIA") {
      plan = "Prueba Gratis (1 Día)";
      expires = new Date(now.getTime() + 1 * 24 * 60 * 60 * 1000).toISOString().split("T")[0];
    } else if (code.startsWith("DEMO3-") || code === "3DIAS") {
      plan = "Prueba Gratis (3 Días)";
      expires = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000).toISOString().split("T")[0];
    } else if (code.startsWith("DEMO7-") || code === "7DIAS") {
      plan = "Prueba Gratis (7 Días)";
      expires = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString().split("T")[0];
    } else if (code.startsWith("DEMO15-")) {
      plan = "Prueba Gratis (15 Días)";
      expires = new Date(now.getTime() + 15 * 24 * 60 * 60 * 1000).toISOString().split("T")[0];
    } else if (code.startsWith("PRO3-")) {
      plan = "Suscripción 3 Meses";
      expires = new Date(now.getTime() + 90 * 24 * 60 * 60 * 1000).toISOString().split("T")[0];
    } else if (code.startsWith("PRO12-")) {
      plan = "Suscripción 1 Año";
      expires = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000).toISOString().split("T")[0];
    } else if (code.startsWith("MES-") || code.startsWith("PRO1-") || code.startsWith("DEMO30-")) {
      plan = "Suscripción 1 Mes";
      expires = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString().split("T")[0];
    } else if (code.startsWith("PERM-") || code.startsWith("VIP-") || code === "PRO2026") {
      plan = "Permanente / Vitalicio";
      expires = "PERMANENTE";
    } else {
      alert("❌ Código de activación no válido.\n\nPor favor verifica el código entregado por el administrador o adquiere tu plan en línea.");
      return;
    }

    activatePro(code, plan, expires);
    const expMsg = expires === "PERMANENTE" ? "Acceso Permanente (Sin Vencimiento)" : `Válido hasta: ${expires}`;
    alert(`🎉 ¡SmarterTV PRO Activado!\n\nPlan: ${plan}\n${expMsg}\n\nLos anuncios han sido eliminados.`);
  }

  function activatePro(key, planName, expiresAt) {
    isPro = true;
    localStorage.setItem(STORAGE_KEYS.IS_PRO, "true");
    localStorage.setItem(STORAGE_KEYS.PRO_KEY, key || "ACTIVATED");
    if (planName) localStorage.setItem(STORAGE_KEYS.PLAN_NAME, planName);
    if (expiresAt) localStorage.setItem(STORAGE_KEYS.EXPIRES_AT, expiresAt);

    document.body.classList.add("user-is-pro");
    document.body.classList.remove("ads-sidebar-active");

    if (timerInterval) clearInterval(timerInterval);
    stopLicensePolling();

    hideAdSidebar();
    syncVideoControls();
    closeProModal();
    updateHeaderBadge();
  }

  return {
    init,
    startTrialTimer,
    pauseTrialTimer,
    openProModal,
    closeProModal,
    activatePro,
    syncVideoControls,
    getDeviceId: () => deviceId,
    isProActive: () => isPro,
  };
})();
