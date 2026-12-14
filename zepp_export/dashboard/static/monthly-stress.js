/**
 * Rolling monthly stress overview, averaged into 2-hour local-time bins.
 */

const MONTHLY_STRESS_DAYS = 30;
let monthlyStressChart = null;

const dailyView = document.getElementById('daily-view');
const monthlyView = document.getElementById('monthly-view');
const dayControls = document.getElementById('day-controls');
const monthlyButton = document.getElementById('btn-monthly');
const monthlyBackButton = document.getElementById('btn-monthly-back');
const monthlyStressSummary = document.getElementById('monthly-stress-summary');
const monthlyZoomOutButton = document.getElementById('btn-monthly-zoom-out');
const monthlyZoomInButton = document.getElementById('btn-monthly-zoom-in');
const monthlyZoomResetButton = document.getElementById('btn-monthly-zoom-reset');

function showMonthlyStressView(show) {
    dailyView.classList.toggle('hidden', show);
    monthlyView.classList.toggle('hidden', !show);
    dayControls.classList.toggle('hidden', show);
    monthlyButton.classList.toggle('hidden', show);
    monthlyBackButton.classList.toggle('hidden', !show);

    if (show) loadMonthlyStress();
}

monthlyButton.addEventListener('click', () => showMonthlyStressView(true));
monthlyBackButton.addEventListener('click', () => showMonthlyStressView(false));

function zoomMonthlyStress(factor) {
    if (!monthlyStressChart) return;

    const scale = monthlyStressChart.scales.x;
    const fullRange = scale.options.max - scale.options.min;
    const currentRange = scale.max - scale.min;
    const center = scale.min + currentRange / 2;
    const targetRange = Math.min(fullRange, Math.max(fullRange / 30, currentRange / factor));
    let min = center - targetRange / 2;
    let max = center + targetRange / 2;

    if (min < scale.options.min) {
        min = scale.options.min;
        max = min + targetRange;
    }
    if (max > scale.options.max) {
        max = scale.options.max;
        min = max - targetRange;
    }

    monthlyStressChart.zoomScale('x', { min, max });
}

monthlyZoomOutButton.addEventListener('click', () => zoomMonthlyStress(0.8));
monthlyZoomInButton.addEventListener('click', () => zoomMonthlyStress(1.25));
monthlyZoomResetButton.addEventListener('click', () => {
    if (monthlyStressChart) monthlyStressChart.resetZoom();
});

function stressReadingHour(time) {
    if (typeof time === 'number') {
        const date = new Date(time);
        return Number.isNaN(date.getTime()) ? null : date.getHours();
    }

    if (typeof time === 'string') {
        const clockTime = time.match(/^(\d{1,2}):\d{2}/);
        if (clockTime) return Number(clockTime[1]);

        const date = new Date(time);
        return Number.isNaN(date.getTime()) ? null : date.getHours();
    }

    return null;
}

function createMonthlyStressPoints(dates, dailyData) {
    const points = [];
    let totalStress = 0;
    let totalReadings = 0;
    let coveredBins = 0;
    let daysWithReadings = 0;

    dates.forEach((date, dateIndex) => {
        const bins = Array.from({ length: 12 }, () => []);
        const records = dailyData[dateIndex];

        if (Array.isArray(records)) {
            records.forEach(record => {
                if (!record || !Array.isArray(record.readings)) return;
                record.readings.forEach(reading => {
                    if (reading.value === null || reading.value === undefined) return;
                    const hour = stressReadingHour(reading.time);
                    const value = Number(reading.value);
                    if (hour === null || hour < 0 || hour >= 24 ||
                        !Number.isFinite(value) || value < 0 || value > 100) {
                        return;
                    }

                    bins[Math.floor(hour / 2)].push(value);
                    totalStress += value;
                    totalReadings += 1;
                });
            });
        }

        if (bins.some(bin => bin.length > 0)) daysWithReadings += 1;

        const [year, month, day] = date.split('-').map(Number);
        bins.forEach((bin, binIndex) => {
            const startHour = binIndex * 2;
            const endHour = startHour + 2;
            const average = bin.length
                ? Math.round((bin.reduce((sum, value) => sum + value, 0) / bin.length) * 10) / 10
                : null;

            if (average !== null) coveredBins += 1;
            points.push({
                x: new Date(year, month - 1, day, startHour + 1).getTime(),
                y: average,
                date,
                binLabel: `${String(startHour).padStart(2, '0')}:00–${String(endHour).padStart(2, '0')}:00`,
            });
        });
    });

    return {
        points,
        totalReadings,
        coveredBins,
        daysWithReadings,
        average: totalReadings
            ? Math.round((totalStress / totalReadings) * 10) / 10
            : null,
    };
}

function createMonthlyStressDates() {
    const lastDate = new Date();
    lastDate.setHours(0, 0, 0, 0);
    const dates = [];

    for (let offset = MONTHLY_STRESS_DAYS - 1; offset >= 0; offset -= 1) {
        const date = new Date(lastDate);
        date.setDate(date.getDate() - offset);
        dates.push(formatDate(date));
    }

    return dates;
}

async function loadMonthlyStress() {
    const dates = createMonthlyStressDates();
    monthlyStressSummary.textContent = 'Loading stress readings…';
    showLoading();

    try {
        const dailyData = await Promise.all(
            dates.map(date => fetchJSON(`${API}/api/stress/${date}`))
        );
        const result = createMonthlyStressPoints(dates, dailyData);

        if (result.totalReadings === 0) {
            monthlyStressSummary.textContent = 'No stress readings were found in the last 30 days.';
        } else {
            monthlyStressSummary.textContent =
                `${result.daysWithReadings} of 30 days · ` +
                `${result.coveredBins} of 360 two-hour intervals · ` +
                `overall average ${result.average}/100`;
        }

        renderMonthlyStressChart(dates, result.points);
    } finally {
        hideLoading();
    }
}

function renderMonthlyStressChart(dates, points) {
    const canvas = document.getElementById('chart-monthly-stress');
    if (monthlyStressChart) {
        monthlyStressChart.destroy();
        monthlyStressChart = null;
    }

    if (!window.Chart) {
        monthlyStressSummary.textContent = 'The chart library could not be loaded.';
        return;
    }

    const [startYear, startMonth, startDay] = dates[0].split('-').map(Number);
    const [endYear, endMonth, endDay] = dates[dates.length - 1].split('-').map(Number);
    const minDate = new Date(startYear, startMonth - 1, startDay).getTime();
    const maxDate = new Date(endYear, endMonth - 1, endDay + 1).getTime();

    monthlyStressChart = new Chart(canvas, {
        type: 'line',
        data: {
            datasets: [{
                label: 'Average stress',
                data: points,
                parsing: false,
                borderColor: '#f59e0b',
                backgroundColor: 'rgba(245, 158, 11, 0.08)',
                borderWidth: 2,
                pointRadius: context => context.raw && context.raw.y !== null ? 2.5 : 0,
                pointHoverRadius: 5,
                pointBackgroundColor: context => {
                    const value = context.raw && context.raw.y;
                    return value === null || value === undefined
                        ? 'transparent'
                        : getStressZoneColor(value);
                },
                pointBorderWidth: 0,
                fill: true,
                tension: 0.35,
                spanGaps: false,
            }],
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: { duration: 450 },
            interaction: { mode: 'nearest', intersect: false },
            plugins: {
                legend: { display: false },
                zoom: {
                    pan: {
                        enabled: true,
                        mode: 'x',
                        threshold: 10,
                    },
                    zoom: {
                        wheel: { enabled: true, speed: 0.05 },
                        pinch: { enabled: true },
                        drag: {
                            enabled: true,
                            backgroundColor: 'rgba(245, 158, 11, 0.18)',
                            borderColor: '#f59e0b',
                            borderWidth: 1,
                        },
                        mode: 'x',
                    },
                    limits: {
                        x: { min: minDate, max: maxDate, minRange: 24 * 60 * 60 * 1000 },
                    },
                },
                tooltip: {
                    backgroundColor: '#1a1d27',
                    borderColor: '#2a2d3a',
                    borderWidth: 1,
                    titleColor: '#e4e4e7',
                    bodyColor: '#e4e4e7',
                    callbacks: {
                        title: items => {
                            const point = items[0].raw;
                            return `${point.date} · ${point.binLabel}`;
                        },
                        label: context => `Average stress: ${context.parsed.y}/100`,
                    },
                },
            },
            scales: {
                x: {
                    type: 'time',
                    min: minDate,
                    max: maxDate,
                    time: {
                        unit: 'day',
                        displayFormats: { day: 'MMM d' },
                    },
                    ticks: {
                        color: '#8b8d97',
                        maxTicksLimit: 15,
                        maxRotation: 0,
                    },
                    grid: { color: 'rgba(42, 45, 58, 0.5)' },
                },
                y: {
                    min: 0,
                    max: 100,
                    title: {
                        display: true,
                        text: 'Average stress',
                        color: '#8b8d97',
                    },
                    ticks: {
                        color: '#8b8d97',
                        stepSize: 25,
                    },
                    grid: { color: 'rgba(42, 45, 58, 0.5)' },
                },
            },
        },
    });
}
