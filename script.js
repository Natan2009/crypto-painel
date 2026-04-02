/* =============================================
   CryptoPanel — script.js
   Fonte: CoinGecko API (free, no key needed)
   Análise técnica: SMA, EMA, RSI, MACD, BB
   Gráfico: atualização a cada 60 segundos
============================================= */

// ── Estado global ─────────────────────────
let moedaSelecionada       = 'bitcoin';
let moedaSelecionadaNome   = 'Bitcoin';
let moedaSelecionadaSymbol = 'BTC';
let moedaSelecionadaIcone  = '';
let chartPrincipal         = null;
let intervaloDias          = 1;
let todasMoedas            = [];
let sparkCharts            = {};

// Dados do gráfico em memória (para atualização incremental)
let chartRawPrices  = [];
let chartRawVolumes = [];
let chartRawTimes   = [];

// Contador regressivo
let countdownSec    = 60;
let countdownTimer  = null;
let graficoTimer    = null;

const TOP_IDS = [
    'bitcoin','ethereum','binancecoin','solana',
    'ripple','cardano','dogecoin','avalanche-2',
    'chainlink','polkadot'
];

// ── Tema ──────────────────────────────────
function alternarTema() {
    const html = document.documentElement;
    const novo = html.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    html.setAttribute('data-theme', novo);
    localStorage.setItem('tema', novo);
    atualizarIconeTema(novo);
    if (chartPrincipal) {
        chartPrincipal.destroy();
        chartPrincipal = null;
        construirGrafico();
    }
}
function atualizarIconeTema(tema) {
    document.getElementById('icon-sun').style.display  = tema === 'dark'  ? 'block' : 'none';
    document.getElementById('icon-moon').style.display = tema === 'light' ? 'block' : 'none';
}
function carregarTema() {
    const t = localStorage.getItem('tema') || 'dark';
    document.documentElement.setAttribute('data-theme', t);
    atualizarIconeTema(t);
}

// ── Helpers ───────────────────────────────
const fmtUSD = (n) => {
    if (n == null) return '--';
    if (n >= 1e12) return `$${(n/1e12).toFixed(2)}T`;
    if (n >= 1e9)  return `$${(n/1e9).toFixed(2)}B`;
    if (n >= 1e6)  return `$${(n/1e6).toFixed(2)}M`;
    if (n >= 1000) return `$${n.toLocaleString('en-US',{maximumFractionDigits:2})}`;
    if (n >= 1)    return `$${n.toFixed(4)}`;
    return `$${n.toFixed(6)}`;
};
const fmtPct = (n) => n == null ? '--' : `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`;
const corTema = () => document.documentElement.getAttribute('data-theme') === 'dark';

function getThemeColors() {
    const dark = corTema();
    return {
        grid:           dark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.05)',
        tick:           dark ? '#4a5578'   : '#9ca3c0',
        tooltip_bg:     dark ? '#1d2438'   : '#ffffff',
        tooltip_text:   dark ? '#e8eaf6'   : '#1a1e3c',
        tooltip_border: dark ? '#232b42'   : '#dde1f0',
    };
}

// ── Countdown ─────────────────────────────
function iniciarCountdown() {
    if (countdownTimer) clearInterval(countdownTimer);
    countdownSec = 60;
    atualizarCountdownUI();
    countdownTimer = setInterval(() => {
        countdownSec--;
        if (countdownSec < 0) countdownSec = 60;
        atualizarCountdownUI();
    }, 1000);
}

function atualizarCountdownUI() {
    const el1 = document.getElementById('countdown');
    const el2 = document.getElementById('chart-next-update');
    if (el1) el1.textContent = `${countdownSec}s`;
    if (el2) el2.textContent = countdownSec > 0
        ? `Atualiza em ${countdownSec}s`
        : 'Atualizando...';
}

// ── Análise Técnica ───────────────────────
function calcSMA(prices, period) {
    if (prices.length < period) return null;
    const slice = prices.slice(-period);
    return slice.reduce((a,b) => a+b, 0) / period;
}

function calcEMA(prices, period) {
    if (prices.length < period) return null;
    const k = 2 / (period + 1);
    let ema = prices.slice(0, period).reduce((a,b) => a+b, 0) / period;
    for (let i = period; i < prices.length; i++) {
        ema = prices[i] * k + ema * (1 - k);
    }
    return ema;
}

function calcRSI(prices, period = 14) {
    if (prices.length < period + 1) return null;
    const changes = [];
    for (let i = 1; i < prices.length; i++) changes.push(prices[i] - prices[i-1]);
    const recent = changes.slice(-period);
    let gains = 0, losses = 0;
    recent.forEach(c => { if (c > 0) gains += c; else losses -= c; });
    const avgGain = gains / period;
    const avgLoss = losses / period;
    if (avgLoss === 0) return 100;
    return 100 - (100 / (1 + avgGain / avgLoss));
}

function calcMACD(prices) {
    if (prices.length < 26) return null;
    const ema12 = calcEMA(prices, 12);
    const ema26 = calcEMA(prices, 26);
    if (!ema12 || !ema26) return null;
    return { macd: ema12 - ema26, ema12, ema26 };
}

function calcBollingerBands(prices, period = 20) {
    if (prices.length < period) return null;
    const slice = prices.slice(-period);
    const sma = slice.reduce((a,b) => a+b, 0) / period;
    const std = Math.sqrt(slice.map(p => (p-sma)**2).reduce((a,b)=>a+b,0) / period);
    return { upper: sma + 2*std, middle: sma, lower: sma - 2*std };
}

function analisarSinais(prices, volumes) {
    const preco = prices[prices.length - 1];
    const resultados = [];
    let compras = 0, vendas = 0, neutros = 0;

    const addR = (id, nome, val, sinal) => {
        if (sinal === 'buy') compras++; else if (sinal === 'sell') vendas++; else neutros++;
        resultados.push({ id, nome, val, sinal });
    };

    const sma7 = calcSMA(prices, 7);
    if (sma7) addR('ind-sma7', 'SMA 7', fmtUSD(sma7), preco > sma7 ? 'buy' : 'sell');

    const sma25 = calcSMA(prices, 25);
    if (sma25) addR('ind-sma25', 'SMA 25', fmtUSD(sma25), preco > sma25 ? 'buy' : 'sell');

    const ema9 = calcEMA(prices, 9);
    if (ema9) addR('ind-ema9', 'EMA 9', fmtUSD(ema9), preco > ema9 ? 'buy' : 'sell');

    const ema21 = calcEMA(prices, 21);
    if (ema21) addR('ind-ema21', 'EMA 21', fmtUSD(ema21), preco > ema21 ? 'buy' : 'sell');

    const rsi = calcRSI(prices, 14);
    if (rsi !== null) {
        const s = rsi < 30 ? 'buy' : rsi > 70 ? 'sell' : 'neutral';
        addR('ind-rsi', 'RSI (14)', rsi.toFixed(1), s);
    }

    const macdData = calcMACD(prices);
    if (macdData) addR('ind-macd', 'MACD', macdData.macd.toFixed(4), macdData.macd > 0 ? 'buy' : 'sell');

    const bb = calcBollingerBands(prices, 20);
    if (bb) {
        const s = preco < bb.lower ? 'buy' : preco > bb.upper ? 'sell' : 'neutral';
        addR('ind-bb', 'Bandas de Bollinger', `${fmtUSD(bb.lower)} | ${fmtUSD(bb.upper)}`, s);
    }

    if (volumes?.length >= 6) {
        const vRec = volumes.slice(-3).reduce((a,b)=>a+b,0)/3;
        const vAnt = volumes.slice(-6,-3).reduce((a,b)=>a+b,0)/3;
        addR('ind-vol-trend', 'Tendência de Volume',
            vRec > vAnt ? '↑ Crescente' : '↓ Decrescente',
            vRec > vAnt ? 'buy' : 'sell');
    }

    let sinalGeral = 'neutral';
    if (compras > vendas + neutros * 0.5) sinalGeral = 'buy';
    else if (vendas > compras + neutros * 0.5) sinalGeral = 'sell';

    return { resultados, compras, vendas, neutros, sinalGeral };
}

function renderizarAnalise(analise) {
    const { resultados, compras, vendas, neutros, sinalGeral } = analise;
    const box = document.getElementById('signal-box');
    box.className = `signal-box ${sinalGeral}`;
    const icons  = { buy:'🟢', sell:'🔴', neutral:'🟡' };
    const labels = { buy:'COMPRAR', sell:'VENDER', neutral:'NEUTRO' };
    document.getElementById('signal-icon').textContent    = icons[sinalGeral];
    document.getElementById('signal-value').textContent   = labels[sinalGeral];
    document.getElementById('signal-buy').textContent     = compras;
    document.getElementById('signal-sell').textContent    = vendas;
    document.getElementById('signal-neutral').textContent = neutros;

    resultados.forEach(r => {
        const el = document.getElementById(r.id);
        if (!el) return;
        const lbl = { buy:'Compra', sell:'Venda', neutral:'Neutro' };
        el.innerHTML = `
            <span class="ind-name">${r.nome}</span>
            <span class="ind-val">${r.val}</span>
            <span class="ind-badge ${r.sinal}">${lbl[r.sinal]}</span>`;
    });
}

// ── Sinal rápido p/ cards e tabela ────────
function sinalRapido(pct24h, pct7d) {
    const score = (pct24h || 0) * 0.6 + (pct7d || 0) * 0.4;
    if (score > 2) return 'buy';
    if (score < -2) return 'sell';
    return 'neutral';
}

// ── CoinGecko — dados globais ─────────────
async function buscarGlobal() {
    try {
        const res = await fetch('https://api.coingecko.com/api/v3/global');
        const { data } = await res.json();
        document.getElementById('global-mcap').textContent    = fmtUSD(data.total_market_cap?.usd);
        document.getElementById('global-vol').textContent     = fmtUSD(data.total_volume?.usd);
        document.getElementById('global-btc-dom').textContent = data.market_cap_percentage?.btc
            ? `${data.market_cap_percentage.btc.toFixed(1)}%` : '--';
        document.getElementById('global-coins').textContent   = data.active_cryptocurrencies
            ? data.active_cryptocurrencies.toLocaleString('pt-br') : '--';
    } catch { /* silencioso */ }
}

// ── Fear & Greed ──────────────────────────
async function buscarFearGreed() {
    try {
        const res = await fetch('https://api.alternative.me/fng/?limit=1');
        const { data } = await res.json();
        const val = parseInt(data[0].value);
        const txt = data[0].value_classification;
        let cor = '#ff4757';
        if (val > 75) cor = '#00d68f';
        else if (val > 50) cor = '#ffd32a';
        else if (val > 25) cor = '#ffab00';
        document.getElementById('fg-number').textContent  = val;
        document.getElementById('fg-text').textContent    = txt;
        document.getElementById('fg-number').style.color = cor;
        document.getElementById('fg-text').style.color   = cor;
        desenharGauge(val, cor);
    } catch {
        document.getElementById('fg-number').textContent = '--';
        document.getElementById('fg-text').textContent   = 'Indisponível';
    }
}

function desenharGauge(val, cor) {
    const canvas = document.getElementById('fgGauge');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width, h = canvas.height;
    ctx.clearRect(0,0,w,h);
    const cx = w/2, cy = h-10, r = h-20;
    ctx.beginPath();
    ctx.arc(cx, cy, r, Math.PI, 2*Math.PI);
    ctx.strokeStyle = corTema() ? '#232b42' : '#dde1f0';
    ctx.lineWidth = 16; ctx.lineCap = 'round'; ctx.stroke();
    const grad = ctx.createLinearGradient(0,0,w,0);
    grad.addColorStop(0,'#ff4757'); grad.addColorStop(0.5,'#ffd32a'); grad.addColorStop(1,'#00d68f');
    ctx.beginPath();
    ctx.arc(cx, cy, r, Math.PI, Math.PI + (val/100)*Math.PI);
    ctx.strokeStyle = grad; ctx.lineWidth = 16; ctx.lineCap = 'round'; ctx.stroke();
    const angle = Math.PI + (val/100)*Math.PI;
    const px = cx + r*Math.cos(angle), py = cy + r*Math.sin(angle);
    ctx.beginPath(); ctx.arc(px, py, 6, 0, 2*Math.PI);
    ctx.fillStyle = cor; ctx.fill();
    ctx.strokeStyle = corTema() ? '#0b0e17' : '#fff'; ctx.lineWidth = 2; ctx.stroke();
}

// ── Top Moedas ────────────────────────────
async function buscarTopMoedas() {
    try {
        const url = `https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=${TOP_IDS.join(',')}&order=market_cap_desc&per_page=10&page=1&sparkline=true&price_change_percentage=1h,24h,7d`;
        const res = await fetch(url);
        const dados = await res.json();
        todasMoedas = dados;
        renderizarCards(dados);
        renderizarTabela(dados);

        // Atualizar header do gráfico com preço mais recente
        const moedaAtual = dados.find(m => m.id === moedaSelecionada);
        if (moedaAtual) atualizarHeaderGrafico(moedaAtual);

    } catch (e) { console.warn('Erro moedas:', e); }
}

function atualizarHeaderGrafico(m) {
    const p24 = m.price_change_percentage_24h_in_currency;
    document.getElementById('detail-price').textContent = fmtUSD(m.current_price);
    const chEl = document.getElementById('detail-change');
    chEl.textContent = fmtPct(p24);
    chEl.className   = `chart-change ${(p24||0) >= 0 ? 'up' : 'down'}`;
    document.getElementById('cs-low').textContent  = fmtUSD(m.low_24h);
    document.getElementById('cs-high').textContent = fmtUSD(m.high_24h);
    document.getElementById('cs-vol').textContent  = fmtUSD(m.total_volume);
    document.getElementById('cs-mcap').textContent = fmtUSD(m.market_cap);
}

function renderizarCards(dados) {
    const container = document.getElementById('crypto-cards');
    container.innerHTML = '';
    dados.forEach(m => {
        const p24   = m.price_change_percentage_24h_in_currency;
        const p7    = m.price_change_percentage_7d_in_currency;
        const sinal = sinalRapido(p24, p7);
        const sinaisTexto = { buy:'🟢 Comprar', sell:'🔴 Vender', neutral:'🟡 Neutro' };
        const card = document.createElement('div');
        card.className = `crypto-card ${m.id === moedaSelecionada ? 'active' : ''}`;
        card.dataset.id = m.id;
        card.innerHTML = `
            <div class="cc-top">
                <div class="cc-coin">
                    <div class="cc-icon"><img src="${m.image}" alt="${m.name}" loading="lazy"></div>
                    <div><div class="cc-name">${m.name}</div><div class="cc-symbol">${m.symbol}</div></div>
                </div>
                <span class="cc-rank">#${m.market_cap_rank}</span>
            </div>
            <div class="cc-price">${fmtUSD(m.current_price)}</div>
            <div class="cc-change ${(p24||0) >= 0 ? 'up' : 'down'}">${fmtPct(p24)} (24h)</div>
            <div class="cc-mcap">Market Cap: ${fmtUSD(m.market_cap)}</div>
            <div class="cc-sparkline"><canvas id="spark-${m.id}" height="40"></canvas></div>
            <div class="cc-signal ${sinal}">${sinaisTexto[sinal]}</div>`;
        card.addEventListener('click', () => selecionarMoeda(m));
        container.appendChild(card);

        if (m.sparkline_in_7d?.price?.length) {
            const sp = m.sparkline_in_7d.price;
            const corSp = sp[sp.length-1] >= sp[0] ? '#00d68f' : '#ff4757';
            if (sparkCharts[m.id]) sparkCharts[m.id].destroy();
            sparkCharts[m.id] = new Chart(document.getElementById(`spark-${m.id}`), {
                type: 'line',
                data: { labels: sp.map((_,i)=>i), datasets:[{ data:sp, borderColor:corSp, borderWidth:1.5, pointRadius:0, tension:0.3, fill:false }] },
                options: { responsive:true, animation:false, plugins:{legend:{display:false},tooltip:{enabled:false}}, scales:{x:{display:false},y:{display:false}} }
            });
        }
    });
}

function selecionarMoeda(m) {
    moedaSelecionada       = m.id;
    moedaSelecionadaNome   = m.name;
    moedaSelecionadaSymbol = m.symbol.toUpperCase();
    moedaSelecionadaIcone  = m.image;

    document.querySelectorAll('.crypto-card').forEach(c =>
        c.classList.toggle('active', c.dataset.id === m.id));

    const iconEl = document.getElementById('detail-icon');
    iconEl.innerHTML = `<img src="${m.image}" alt="${m.name}" style="width:100%;height:100%;border-radius:50%;object-fit:cover">`;
    document.getElementById('detail-name').textContent         = m.name;
    document.getElementById('detail-symbol').textContent       = m.symbol.toUpperCase();
    document.getElementById('analysis-coin-name').textContent  = m.symbol.toUpperCase();
    atualizarHeaderGrafico(m);

    // Resetar para 24h e recarregar
    intervaloDias = 1;
    document.querySelectorAll('.interval-btn').forEach(b =>
        b.classList.toggle('active', b.dataset.days === '1'));

    if (chartPrincipal) { chartPrincipal.destroy(); chartPrincipal = null; }
    carregarGraficoPrincipal(m.id, 1);

    // Reiniciar ciclo de auto-atualização do gráfico
    iniciarAutoAtualizacaoGrafico();
}

// ── Construir/montar o gráfico do zero ────
function construirGrafico() {
    if (!chartRawPrices.length) return;

    const primeiroPreco = chartRawPrices[0];
    const ultimoPreco   = chartRawPrices[chartRawPrices.length - 1];
    const subida   = ultimoPreco >= primeiroPreco;
    const corLinha = subida ? '#00d68f' : '#ff4757';
    const corFill  = subida ? 'rgba(0,214,143,0.07)' : 'rgba(255,71,87,0.07)';

    // SMA 20 overlay
    const smaOverlay = chartRawPrices.map((_, i) => {
        if (i < 20) return null;
        const s = chartRawPrices.slice(i-20, i).reduce((a,b)=>a+b,0)/20;
        return { x: chartRawTimes[i], y: s };
    }).filter(Boolean);

    const precos = chartRawPrices.map((p, i) => ({ x: chartRawTimes[i], y: p }));
    const tc = getThemeColors();

    if (chartPrincipal) chartPrincipal.destroy();
    chartPrincipal = new Chart(document.getElementById('mainChart'), {
        type: 'line',
        data: {
            datasets: [
                {
                    label: moedaSelecionadaNome,
                    data: precos,
                    borderColor: corLinha,
                    backgroundColor: corFill,
                    borderWidth: 2,
                    pointRadius: 0,
                    pointHoverRadius: 4,
                    tension: 0.3,
                    fill: true,
                    order: 1,
                },
                {
                    label: 'SMA 20',
                    data: smaOverlay,
                    borderColor: 'rgba(108,99,255,0.8)',
                    borderWidth: 1.5,
                    borderDash: [4, 3],
                    pointRadius: 0,
                    tension: 0.3,
                    fill: false,
                    order: 2,
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: { duration: 300 },
            interaction: { mode: 'index', intersect: false },
            plugins: {
                legend: {
                    display: true, position: 'top',
                    labels: { color: tc.tick, font:{size:11}, boxWidth:16, padding:12, usePointStyle:true }
                },
                tooltip: {
                    backgroundColor: tc.tooltip_bg,
                    titleColor: tc.tooltip_text,
                    bodyColor:  tc.tooltip_text,
                    borderColor: tc.tooltip_border,
                    borderWidth: 1, padding: 10, cornerRadius: 8,
                    callbacks: {
                        label: ctx => ctx.datasetIndex === 0
                            ? ` ${fmtUSD(ctx.parsed.y)}`
                            : ` SMA 20: ${fmtUSD(ctx.parsed.y)}`
                    }
                }
            },
            scales: {
                x: {
                    type: 'time',
                    time: {
                        tooltipFormat: intervaloDias <= 1 ? 'HH:mm' : 'dd/MM',
                        displayFormats: { hour:'HH:mm', day:'dd/MM' }
                    },
                    grid: { color: tc.grid },
                    ticks: { color: tc.tick, font:{size:11}, maxTicksLimit:8 },
                    border: { display: false }
                },
                y: {
                    position: 'right',
                    grid: { color: tc.grid },
                    ticks: { color: tc.tick, font:{size:11}, callback: v => fmtUSD(v) },
                    border: { display: false }
                }
            }
        }
    });
}

// ── Carregar gráfico (busca API completa) ─
async function carregarGraficoPrincipal(coinId, days) {
    const canvas = document.getElementById('mainChart');
    canvas.style.opacity = '0.4';
    try {
        const interval = days <= 1 ? 'hourly' : 'daily';
        const url = `https://api.coingecko.com/api/v3/coins/${coinId}/market_chart?vs_currency=usd&days=${days}&interval=${interval}`;
        const res  = await fetch(url);
        const data = await res.json();

        chartRawPrices  = data.prices.map(p => p[1]);
        chartRawVolumes = data.total_volumes.map(v => v[1]);
        chartRawTimes   = data.prices.map(p => p[0]);

        document.getElementById('cs-open').textContent = fmtUSD(chartRawPrices[0]);
        construirGrafico();
        canvas.style.opacity = '1';

        const analise = analisarSinais(chartRawPrices, chartRawVolumes);
        renderizarAnalise(analise);
    } catch (e) {
        console.warn('Erro gráfico:', e);
        canvas.style.opacity = '1';
    }
}

// ── Atualização incremental do gráfico ────
// Busca só o preço atual e adiciona ao final do dataset sem recarregar tudo
async function atualizarGraficoIncremental() {
    try {
        const url = `https://api.coingecko.com/api/v3/simple/price?ids=${moedaSelecionada}&vs_currencies=usd&include_24hr_vol=true`;
        const res  = await fetch(url);
        const data = await res.json();
        const novoPreco  = data[moedaSelecionada]?.usd;
        const novoVolume = data[moedaSelecionada]?.usd_24h_vol;

        if (!novoPreco || !chartPrincipal) return;

        const agora = Date.now();

        // Acrescentar ponto novo
        chartRawPrices.push(novoPreco);
        chartRawTimes.push(agora);
        if (novoVolume) chartRawVolumes.push(novoVolume);

        // Limitar tamanho do histórico em memória (manter últimos 200 pontos para não pesar)
        const MAX = 500;
        if (chartRawPrices.length > MAX) {
            chartRawPrices  = chartRawPrices.slice(-MAX);
            chartRawTimes   = chartRawTimes.slice(-MAX);
            chartRawVolumes = chartRawVolumes.slice(-MAX);
        }

        // Atualizar datasets existentes SEM destruir o gráfico (smooth update)
        const novosDados = chartRawPrices.map((p, i) => ({ x: chartRawTimes[i], y: p }));

        // SMA 20 recalculada
        const novaSMA = chartRawPrices.map((_, i) => {
            if (i < 20) return null;
            const s = chartRawPrices.slice(i-20, i).reduce((a,b)=>a+b,0)/20;
            return { x: chartRawTimes[i], y: s };
        }).filter(Boolean);

        // Atualizar cor conforme tendência atual
        const subida   = chartRawPrices[chartRawPrices.length-1] >= chartRawPrices[0];
        const corLinha = subida ? '#00d68f' : '#ff4757';
        const corFill  = subida ? 'rgba(0,214,143,0.07)' : 'rgba(255,71,87,0.07)';

        chartPrincipal.data.datasets[0].data         = novosDados;
        chartPrincipal.data.datasets[0].borderColor  = corLinha;
        chartPrincipal.data.datasets[0].backgroundColor = corFill;
        chartPrincipal.data.datasets[1].data         = novaSMA;

        chartPrincipal.update('none'); // 'none' = sem animação, mais fluido

        // Atualizar stats
        const moedaAtual = todasMoedas.find(m => m.id === moedaSelecionada);
        if (moedaAtual) {
            moedaAtual.current_price = novoPreco;
            atualizarHeaderGrafico(moedaAtual);
        }

        // Re-analise técnica
        const analise = analisarSinais(chartRawPrices, chartRawVolumes);
        renderizarAnalise(analise);

        // Flash no preço indicando nova atualização
        const priceEl = document.getElementById('detail-price');
        priceEl.classList.add('price-flash');
        setTimeout(() => priceEl.classList.remove('price-flash'), 600);

    } catch (e) { console.warn('Erro atualização incremental:', e); }
}

// ── Auto-atualização do gráfico (60s) ─────
function iniciarAutoAtualizacaoGrafico() {
    if (graficoTimer) clearInterval(graficoTimer);
    iniciarCountdown();
    graficoTimer = setInterval(async () => {
        countdownSec = 60;
        atualizarCountdownUI();
        await atualizarGraficoIncremental();
        iniciarCountdown();
    }, 60 * 1000);
}

// ── Tabela ────────────────────────────────
function renderizarTabela(dados) {
    const tbody = document.getElementById('market-tbody');
    tbody.innerHTML = dados.map(m => {
        const p1h  = m.price_change_percentage_1h_in_currency;
        const p24  = m.price_change_percentage_24h_in_currency;
        const p7d  = m.price_change_percentage_7d_in_currency;
        const sinal = sinalRapido(p24, p7d);
        const sinaisTexto = { buy:'🟢 Comprar', sell:'🔴 Vender', neutral:'🟡 Neutro' };
        const cls = v => v == null ? '' : v >= 0 ? 'up' : 'down';
        return `<tr onclick="selecionarMoedaPorId('${m.id}')">
            <td style="color:var(--text3);font-weight:700">${m.market_cap_rank}</td>
            <td><div class="td-coin">
                <img src="${m.image}" alt="${m.name}" loading="lazy">
                <div><div class="td-coin-name">${m.name}</div><div class="td-coin-symbol">${m.symbol}</div></div>
            </div></td>
            <td style="font-weight:700">${fmtUSD(m.current_price)}</td>
            <td class="${cls(p1h)}">${fmtPct(p1h)}</td>
            <td class="${cls(p24)}">${fmtPct(p24)}</td>
            <td class="${cls(p7d)}">${fmtPct(p7d)}</td>
            <td>${fmtUSD(m.market_cap)}</td>
            <td>${fmtUSD(m.total_volume)}</td>
            <td class="spark-cell"><canvas id="tspark-${m.id}" width="90" height="32"></canvas></td>
            <td><span class="signal-pill ${sinal}">${sinaisTexto[sinal]}</span></td>
        </tr>`;
    }).join('');

    dados.forEach(m => {
        const sp = m.sparkline_in_7d?.price;
        if (!sp?.length) return;
        const el = document.getElementById(`tspark-${m.id}`);
        if (!el) return;
        const corSp = sp[sp.length-1] >= sp[0] ? '#00d68f' : '#ff4757';
        new Chart(el, {
            type: 'line',
            data: { labels: sp.map((_,i)=>i), datasets:[{ data:sp, borderColor:corSp, borderWidth:1.5, pointRadius:0, tension:0.3, fill:false }] },
            options: { responsive:false, animation:false, plugins:{legend:{display:false},tooltip:{enabled:false}}, scales:{x:{display:false},y:{display:false}} }
        });
    });
}

function filtrarTabela() {
    const q = document.getElementById('search-input').value.toLowerCase();
    renderizarTabela(todasMoedas.filter(m =>
        m.name.toLowerCase().includes(q) || m.symbol.toLowerCase().includes(q)));
}

function selecionarMoedaPorId(id) {
    const m = todasMoedas.find(x => x.id === id);
    if (m) {
        selecionarMoeda(m);
        document.querySelector('.chart-section').scrollIntoView({ behavior:'smooth', block:'start' });
    }
}

// ── Intervalos do gráfico ─────────────────
document.querySelectorAll('.interval-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        document.querySelectorAll('.interval-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        intervaloDias = parseInt(btn.dataset.days);
        if (chartPrincipal) { chartPrincipal.destroy(); chartPrincipal = null; }
        carregarGraficoPrincipal(moedaSelecionada, intervaloDias);
        iniciarAutoAtualizacaoGrafico();
    });
});

// ── Timestamp ─────────────────────────────
function atualizarTimestamp() {
    const h = new Date().toLocaleTimeString('pt-br', { hour:'2-digit', minute:'2-digit', second:'2-digit' });
    document.getElementById('update-time').textContent = `Atualizado ${h}`;
}

// ── Refresh btn ───────────────────────────
async function atualizarTudo() {
    const btn = document.getElementById('btn-refresh');
    btn.classList.add('spin');
    await Promise.all([ buscarGlobal(), buscarFearGreed(), buscarTopMoedas() ]);
    await carregarGraficoPrincipal(moedaSelecionada, intervaloDias);
    iniciarAutoAtualizacaoGrafico();
    btn.classList.remove('spin');
    atualizarTimestamp();
}

// ── INIT ──────────────────────────────────
async function init() {
    carregarTema();
    await atualizarTudo();

    // Selecionar Bitcoin por padrão
    const btc = todasMoedas.find(m => m.id === 'bitcoin');
    if (btc) selecionarMoeda(btc);

    // Auto-refresh geral a cada 5 minutos (cards, tabela, global)
    setInterval(async () => {
        await Promise.all([ buscarGlobal(), buscarFearGreed(), buscarTopMoedas() ]);
        atualizarTimestamp();
    }, 5 * 60 * 1000);
}

init();
