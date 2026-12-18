/**
 * Rolling monthly stress overview, averaged into 2-hour local-time bins.
 */

const MONTHLY_STRESS_DAYS = 30;
let monthlyStressChart = null;
let monthlyStressZoneChart = null;

const dailyView = document.getElementById('daily-view');
const monthlyView = document.getElementById('monthly-view');
const dayControls = document.getElementById('day-controls');
const monthlyButton = document.getElementById('btn-monthly');
const monthlyBackButton = document.getElementById('btn-monthly-back');
const monthlyStressSummary = document.getElementById('monthly-stress-summary');
const monthlyStressDescription = document.getElementById('monthly-stress-description');
const monthlyCalendarPickerButton = document.getElementById('btn-calendar-picker');
const monthlyCalendarPicker = document.getElementById('monthly-calendar-picker');
const monthlyCalendarHelp = document.getElementById('monthly-calendar-help');
const monthlyCalendarOptions = document.getElementById('monthly-calendar-options');
const monthlyCalendarSaveButton = document.getElementById('btn-calendar-save');
const monthlyCalendarStatus = document.getElementById('monthly-calendar-status');
const monthlyZoomOutButton = document.getElementById('btn-monthly-zoom-out');
const monthlyZoomInButton = document.getElementById('btn-monthly-zoom-in');
const monthlyZoomResetButton = document.getElementById('btn-monthly-zoom-reset');
const monthlyBinSizeInput = document.getElementById('monthly-stress-bin-size');
const monthlyBinSizeLabel = document.getElementById('monthly-stress-bin-label');
let monthlyStressBinHours = 2;
let monthlyStressDates = null;
let monthlyStressDailyData = null;
let monthlySleepScores = new Map();
let monthlySleepScoreError = null;
let monthlyCalendars = [];
let monthlySelectedCalendarIds = [];
let monthlyCalendarEvents = [];
let monthlyCalendarConfigured = false;

const MONTHLY_CALENDAR_COLORS = [
    '#3b82f6',
    '#f472b6',
    '#22d3ee',
    '#a3e635',
    '#facc15',
    '#fb923c',
];

function showMonthlyStressView(show) {
    dailyView.classList.toggle('hidden', show);
    monthlyView.classList.toggle('hidden', !show);
    dayControls.classList.toggle('hidden', show);
    monthlyButton.classList.toggle('hidden', show);
    monthlyBackButton.classList.toggle('hidden', !show);

    if (show) loadMonthlyDashboard();
}

monthlyButton.addEventListener('click', () => showMonthlyStressView(true));
monthlyBackButton.addEventListener('click', () => showMonthlyStressView(false));

function scheduleDailyMonthlyRefresh() {
    const now = new Date();
    const nextRefresh = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() + 1,
        0,
        5
    );

    window.setTimeout(() => {
        if (!monthlyView.classList.contains('hidden')) loadMonthlyDashboard();
        scheduleDailyMonthlyRefresh();
    }, nextRefresh.getTime() - now.getTime());
}

scheduleDailyMonthlyRefresh();

monthlyCalendarPickerButton.addEventListener('click', async () => {
    const expanded = monthlyCalendarPickerButton.getAttribute('aria-expanded') === 'true';
    monthlyCalendarPickerButton.setAttribute('aria-expanded', String(!expanded));
    monthlyCalendarPicker.classList.toggle('hidden', expanded);
    if (!expanded) await loadMonthlyCalendarSettings();
});
monthlyCalendarSaveButton.addEventListener('click', saveMonthlyCalendarSelection);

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

function formatBinSize(hours) {
    return `${Number.isInteger(hours) ? hours : hours.toFixed(1)} ${hours === 1 ? 'hour' : 'hours'}`;
}

function formatClockHour(hours) {
    const totalMinutes = Math.round(hours * 60);
    if (totalMinutes === 24 * 60) return '24:00';
    const hour = Math.floor(totalMinutes / 60) % 24;
    const minutes = totalMinutes % 60;
    return `${String(hour).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function stressReadingHour(time) {
    if (typeof time === 'number') {
        const date = new Date(time);
        if (Number.isNaN(date.getTime())) return null;
        return date.getHours() + date.getMinutes() / 60;
    }

    if (typeof time === 'string') {
        const clockTime = time.match(/^(\d{1,2}):(\d{2})/);
        if (clockTime) {
            const hour = Number(clockTime[1]);
            const minutes = Number(clockTime[2]);
            if (hour < 24 && minutes < 60) return hour + minutes / 60;
            return null;
        }

        const date = new Date(time);
        if (Number.isNaN(date.getTime())) return null;
        return date.getHours() + date.getMinutes() / 60;
    }

    return null;
}

function createMonthlyStressPoints(dates, dailyData, binHours) {
    const points = [];
    let totalStress = 0;
    let totalReadings = 0;
    let coveredBins = 0;
    let daysWithReadings = 0;
    const binCount = Math.ceil(24 / binHours);
    const binCountPerMonth = binCount * MONTHLY_STRESS_DAYS;

    dates.forEach((date, dateIndex) => {
        const bins = Array.from({ length: binCount }, () => []);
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

                    bins[Math.floor(hour / binHours)].push(value);
                    totalStress += value;
                    totalReadings += 1;
                });
            });
        }

        if (bins.some(bin => bin.length > 0)) daysWithReadings += 1;

        const [year, month, day] = date.split('-').map(Number);
        bins.forEach((bin, binIndex) => {
            const startHour = binIndex * binHours;
            const endHour = Math.min(startHour + binHours, 24);
            const average = bin.length
                ? Math.round((bin.reduce((sum, value) => sum + value, 0) / bin.length) * 10) / 10
                : null;

            if (average !== null) coveredBins += 1;
            const dayStart = new Date(year, month - 1, day).getTime();
            const middleHour = startHour + (endHour - startHour) / 2;
            points.push({
                x: dayStart + middleHour * 60 * 60 * 1000,
                y: average,
                date,
                binLabel: `${formatClockHour(startHour)}–${formatClockHour(endHour)}`,
            });
        });
    });

    return {
        points,
        totalReadings,
        coveredBins,
        daysWithReadings,
        binCountPerMonth,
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
    const sleepDates = dates.slice(1);
    const refreshDates = new Set(dates.slice(-2));
    monthlyStressSummary.textContent = 'Loading stress readings and sleep scores…';
    showLoading();

    try {
        const [dailyData, sleepResults] = await Promise.all([
            Promise.all(
                dates.map(date => fetchJSON(
                    `${API}/api/stress/${date}${refreshDates.has(date) ? '?refresh=1' : ''}`
                ))
            ),
            Promise.all(sleepDates.map(async date => {
                try {
                    return { sleep: await fetchJSON(`${API}/api/sleep/${date}`) };
                } catch (error) {
                    return { error };
                }
            })),
        ]);
        monthlySleepScores = new Map();
        const failedSleepResults = [];
        sleepResults.forEach(result => {
            if (result.error) {
                failedSleepResults.push(result.error);
                return;
            }

            const sleep = result.sleep;
            const hasScore = sleep && sleep.sleep_score !== null &&
                sleep.sleep_score !== undefined && sleep.sleep_score !== '';
            const score = hasScore ? Number(sleep.sleep_score) : NaN;
            const phaseDate = getSleepScorePhaseDate(sleep);
            if (phaseDate && hasScore && Number.isFinite(score) && score >= 0 && score <= 100) {
                monthlySleepScores.set(phaseDate, score);
            }
        });
        const firstSleepError = failedSleepResults[0];
        monthlySleepScoreError = failedSleepResults.length
            ? `Sleep scores unavailable for ${failedSleepResults.length} date(s): ` +
                `${firstSleepError && firstSleepError.message
                    ? firstSleepError.message
                    : String(firstSleepError)}`
            : null;
        monthlyStressDates = dates;
        monthlyStressDailyData = dailyData;
        renderMonthlyStressData();
    } finally {
        hideLoading();
    }
}

async function loadMonthlyDashboard() {
    monthlyStressDates = null;
    monthlyCalendarEvents = [];
    monthlyCalendarStatus.textContent = 'Checking saved calendar selection…';

    await Promise.all([
        loadMonthlyStress(),
        loadMonthlyCalendarSettings(),
    ]);
    await loadMonthlyCalendarEvents();
}

async function calendarApiFetch(path, options) {
    let response;
    try {
        response = await fetch(`${API}${path}`, options);
    } catch (error) {
        throw new Error('Could not reach the local calendar API.');
    }

    let payload;
    try {
        payload = await response.json();
    } catch (error) {
        throw new Error('The local calendar API returned an invalid response.');
    }

    if (!response.ok) {
        throw new Error(payload.error || `Calendar request failed (${response.status}).`);
    }
    return payload;
}

async function loadMonthlyCalendarSettings() {
    monthlyCalendarConfigured = false;
    try {
        const result = await calendarApiFetch('/api/calendar/calendars');
        monthlyCalendarConfigured = result.configured === true;
        monthlyCalendars = result.calendars || [];
        monthlySelectedCalendarIds = result.selected_ids || [];

        if (!monthlyCalendarConfigured) {
            monthlyCalendarHelp.textContent =
                'Set ICLOUD_USERNAME and ICLOUD_APP_PASSWORD in your local .env file, then restart the dashboard.';
            monthlyCalendarStatus.textContent = 'iCloud Calendar is not configured.';
            monthlyCalendarOptions.replaceChildren();
            monthlyCalendarSaveButton.disabled = true;
            return;
        }

        monthlyCalendarHelp.textContent =
            'Choose which calendars to show above each day. Event titles stay on this local dashboard.';
        monthlyCalendarSaveButton.disabled = false;
        renderMonthlyCalendarOptions();
        monthlyCalendarStatus.textContent =
            `${monthlySelectedCalendarIds.length} calendar(s) selected.`;
    } catch (error) {
        monthlyCalendars = [];
        monthlySelectedCalendarIds = [];
        monthlyCalendarOptions.replaceChildren();
        monthlyCalendarSaveButton.disabled = true;
        monthlyCalendarStatus.textContent = `Calendar sync failed: ${error.message}`;
        monthlyCalendarHelp.textContent =
            'Check the iCloud credentials and network connection, then reopen this view.';
    }
}

function renderMonthlyCalendarOptions() {
    monthlyCalendarOptions.replaceChildren();
    const colors = getMonthlyCalendarColors();

    monthlyCalendars.forEach(calendar => {
        const label = document.createElement('label');
        label.className = 'monthly-calendar-option';

        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.value = calendar.id;
        checkbox.dataset.calendarId = calendar.id;
        checkbox.checked = monthlySelectedCalendarIds.includes(calendar.id);

        const swatch = document.createElement('span');
        swatch.className = 'monthly-calendar-swatch';
        swatch.style.backgroundColor = colors.get(calendar.id);

        const name = document.createElement('span');
        name.textContent = calendar.name;

        label.append(checkbox, swatch, name);
        monthlyCalendarOptions.appendChild(label);
    });
}

async function saveMonthlyCalendarSelection() {
    const calendarIds = Array.from(
        monthlyCalendarOptions.querySelectorAll('input[type="checkbox"]:checked'),
        checkbox => checkbox.dataset.calendarId
    );
    monthlyCalendarSaveButton.disabled = true;
    monthlyCalendarStatus.textContent = 'Saving calendar selection…';

    try {
        const result = await calendarApiFetch('/api/calendar/selection', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ calendar_ids: calendarIds }),
        });
        monthlySelectedCalendarIds = result.selected_ids;
        await loadMonthlyCalendarEvents();
    } catch (error) {
        monthlyCalendarStatus.textContent = `Could not save calendars: ${error.message}`;
    } finally {
        monthlyCalendarSaveButton.disabled = false;
    }
}

async function loadMonthlyCalendarEvents() {
    if (!monthlyStressDates) return;

    monthlyCalendarStatus.textContent = 'Syncing calendar events…';
    const params = new URLSearchParams({
        from: monthlyStressDates[0],
        to: monthlyStressDates[monthlyStressDates.length - 1],
    });

    try {
        const result = await calendarApiFetch(`/api/calendar/events?${params}`);
        monthlyCalendarConfigured = result.configured === true;
        monthlySelectedCalendarIds = result.selected_ids || [];
        monthlyCalendarEvents = result.events || [];
        if (!monthlyCalendarConfigured) {
            monthlyCalendarStatus.textContent = 'iCloud Calendar is not configured.';
        } else if (monthlySelectedCalendarIds.length === 0) {
            monthlyCalendarStatus.textContent = 'No calendars selected. Choose calendars to connect.';
        } else {
            monthlyCalendarStatus.textContent =
                `${monthlyCalendarEvents.length} event(s) from ` +
                `${monthlySelectedCalendarIds.length} selected calendar(s).`;
        }
    } catch (error) {
        monthlyCalendarEvents = [];
        monthlyCalendarStatus.textContent = `Calendar sync failed: ${error.message}`;
    }

    renderMonthlyPhaseHeatmap(
        monthlyStressDates,
        monthlyStressDailyData,
        monthlySleepScores,
        monthlyCalendarEvents
    );
}

function renderMonthlyStressData() {
    if (!monthlyStressDates || !monthlyStressDailyData) return;

    const result = createMonthlyStressPoints(
        monthlyStressDates,
        monthlyStressDailyData,
        monthlyStressBinHours
    );
    const binLabel = formatBinSize(monthlyStressBinHours);

    if (result.totalReadings === 0) {
        monthlyStressSummary.textContent = 'No stress readings were found in the last 30 days.';
    } else {
        monthlyStressSummary.textContent =
            `${result.daysWithReadings} of 30 days · ` +
            `${result.coveredBins} of ${result.binCountPerMonth} ${binLabel} intervals · ` +
            `overall average ${result.average}/100`;
    }

    monthlyStressDescription.textContent =
        `Each point is the average stress for a ${binLabel} interval. Gaps mean no readings were recorded.`;
    if (monthlySleepScoreError) {
        monthlyStressSummary.textContent += ` · ${monthlySleepScoreError}`;
    }
    renderMonthlyStressChart(monthlyStressDates, result.points);
    renderMonthlyStressZoneChart(monthlyStressDates, monthlyStressDailyData);
    renderMonthlyPhaseHeatmap(
        monthlyStressDates,
        monthlyStressDailyData,
        monthlySleepScores,
        monthlyCalendarEvents
    );
}

monthlyBinSizeInput.addEventListener('input', () => {
    monthlyStressBinHours = Number(monthlyBinSizeInput.value);
    monthlyBinSizeLabel.value = formatBinSize(monthlyStressBinHours);
    monthlyBinSizeLabel.textContent = formatBinSize(monthlyStressBinHours);
    renderMonthlyStressData();
});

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

function renderMonthlyStressZoneChart(dates, dailyData) {
    const canvas = document.getElementById('chart-monthly-stress-zones');
    if (monthlyStressZoneChart) {
        monthlyStressZoneChart.destroy();
        monthlyStressZoneChart = null;
    }

    if (!window.Chart) return;

    const zoneConfig = [
        { key: 'relaxed', label: 'Relaxed', color: '#22c55e' },
        { key: 'normal', label: 'Normal', color: '#3b82f6' },
        { key: 'medium', label: 'Medium', color: '#f59e0b' },
        { key: 'high', label: 'High', color: '#ef4444' },
    ];

    const datasets = zoneConfig.map(zone => ({
        label: zone.label,
        backgroundColor: zone.color,
        borderColor: zone.color,
        borderWidth: 0,
        borderSkipped: false,
        stack: 'stress-zones',
        data: dates.map((date, dateIndex) => {
            const [year, month, day] = date.split('-').map(Number);
            const records = dailyData[dateIndex];
            let value = null;

            if (Array.isArray(records)) {
                const record = records.find(item =>
                    item && item.zone_percentages && item.zone_percentages[zone.key] != null
                );
                if (record) value = Number(record.zone_percentages[zone.key]);
            }

            return {
                x: new Date(year, month - 1, day).getTime(),
                y: Number.isFinite(value) ? value : null,
                date,
            };
        }),
    }));

    const [startYear, startMonth, startDay] = dates[0].split('-').map(Number);
    const [endYear, endMonth, endDay] = dates[dates.length - 1].split('-').map(Number);
    const minDate = new Date(startYear, startMonth - 1, startDay).getTime();
    const maxDate = new Date(endYear, endMonth - 1, endDay + 1).getTime();

    monthlyStressZoneChart = new Chart(canvas, {
        type: 'bar',
        data: { datasets },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: { duration: 450 },
            interaction: { mode: 'index', intersect: false },
            plugins: {
                legend: { display: false },
                tooltip: {
                    backgroundColor: '#1a1d27',
                    borderColor: '#2a2d3a',
                    borderWidth: 1,
                    titleColor: '#e4e4e7',
                    bodyColor: '#e4e4e7',
                    callbacks: {
                        title: items => items[0].raw.date,
                        label: context => `${context.dataset.label}: ${context.parsed.y ?? '--'}%`,
                    },
                },
            },
            scales: {
                x: {
                    type: 'time',
                    stacked: true,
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
                    barPercentage: 0.8,
                    categoryPercentage: 0.8,
                },
                y: {
                    stacked: true,
                    min: 0,
                    max: 100,
                    title: {
                        display: true,
                        text: 'Percentage',
                        color: '#8b8d97',
                    },
                    ticks: {
                        color: '#8b8d97',
                        stepSize: 25,
                        callback: value => `${value}%`,
                    },
                    grid: { color: 'rgba(42, 45, 58, 0.5)' },
                },
            },
        },
    });
}

const MONTHLY_PHASES = [
    { key: 'sleep', label: 'Sleep', start: 22.25, end: 6.25, expectedMinutes: 480 },
    { key: 'meditation', label: 'Meditation', start: 6.5, end: 8, expectedMinutes: 90 },
    { key: 'morning', label: 'Morning', start: 8, end: 12, expectedMinutes: 240 },
    { key: 'afternoon', label: 'Afternoon', start: 12, end: 16, expectedMinutes: 240 },
    { key: 'evening', label: 'Evening', start: 16, end: 22, expectedMinutes: 360 },
];

function formatPhaseTime(hour) {
    const totalMinutes = Math.round(hour * 60);
    const hours = Math.floor(totalMinutes / 60) % 24;
    const minutes = totalMinutes % 60;
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function getPhaseTimeSpan(phase) {
    const nextDay = phase.end <= phase.start ? ' (next day)' : '';
    return `${formatPhaseTime(phase.start)}–${formatPhaseTime(phase.end)}${nextDay}`;
}

function getSleepScorePhaseDate(sleep) {
    if (!sleep || typeof sleep.start !== 'string') return null;

    const sleepStart = new Date(sleep.start);
    if (Number.isNaN(sleepStart.getTime())) return null;

    const sleepPhase = MONTHLY_PHASES.find(phase => phase.key === 'sleep');
    const startHour = sleepStart.getHours() + sleepStart.getMinutes() / 60;
    const phaseDate = new Date(sleepStart);
    if (startHour < sleepPhase.end) {
        phaseDate.setDate(phaseDate.getDate() - 1);
    }
    return formatDate(phaseDate);
}

function getSleepScoreCategory(score) {
    if (score >= 90) return 'excellent';
    if (score >= 80) return 'good';
    if (score >= 60) return 'fair';
    return 'poor';
}

function collectPhaseValues(records, nextRecords, phase) {
    const values = [];

    function collect(source, predicate) {
        if (!Array.isArray(source)) return;
        source.forEach(record => {
            if (!record || !Array.isArray(record.readings)) return;
            record.readings.forEach(reading => {
                if (reading.value === null || reading.value === undefined) return;
                const hour = stressReadingHour(reading.time);
                const value = Number(reading.value);
                if (hour === null || !predicate(hour) ||
                    !Number.isFinite(value) || value < 0 || value > 100) return;
                values.push(value);
            });
        });
    }

    if (phase.key === 'sleep') {
        collect(records, hour => hour >= phase.start && hour < 24);
        collect(nextRecords, hour => hour >= 0 && hour < phase.end);
    } else {
        collect(records, hour => hour >= phase.start && hour < phase.end);
    }

    if (values.length < 3) return null;

    const estimatedMinutes = values.length * 5;

    return {
        average: Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 10) / 10,
        coverage: Math.min(100, Math.round((estimatedMinutes / phase.expectedMinutes) * 100)),
        readings: values.length,
    };
}

function getPhaseHeatmapColor(value) {
    const stops = [
        { value: 15, color: [34, 197, 94] },
        { value: 50, color: [250, 204, 21] },
        { value: 80, color: [239, 68, 68] },
    ];
    const boundedValue = Math.max(15, Math.min(85, value));
    const upperIndex = stops.findIndex(stop => stop.value >= boundedValue);
    if (upperIndex === -1) return `rgb(${stops[stops.length - 1].color.join(', ')})`;
    if (upperIndex <= 0) return `rgb(${stops[0].color.join(', ')})`;

    const lower = stops[upperIndex - 1];
    const upper = stops[upperIndex];
    const ratio = (boundedValue - lower.value) / (upper.value - lower.value);
    const color = lower.color.map((channel, index) =>
        Math.round(channel + (upper.color[index] - channel) * ratio)
    );
    return `rgb(${color.join(', ')})`;
}

function averagePhaseValues(values) {
    const available = values.filter(value => value !== null);
    if (available.length === 0) return null;
    return available.reduce((sum, value) => sum + value.average, 0) / available.length;
}

function getMean(values) {
    if (values.length === 0) return null;
    return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function getCompleteDayIndexes(phaseSeries, dates) {
    return dates.map((_, index) => index).filter(index =>
        MONTHLY_PHASES.every(phase => {
            const result = (phaseSeries.get(phase.key) || [])[index];
            return result !== null && result !== undefined;
        })
    );
}

function getLowestPhaseDayIndexes(values, completeDayIndexes) {
    return completeDayIndexes
        .map(index => ({ index, average: values[index].average }))
        .sort((first, second) =>
            first.average - second.average || first.index - second.index
        )
        .slice(0, 3)
        .map(day => day.index);
}

function getPhaseEntries(values, dates, indexes) {
    return indexes.map(index => ({
        date: dates[index],
        result: values[index],
    }));
}

function formatInsightDate(date) {
    return new Date(`${date}T12:00:00`).toLocaleDateString('de-DE', {
        day: 'numeric',
        month: 'long',
    });
}

function getEventsForDate(date, events) {
    return events.filter(event => event.start_date <= date && event.end_date >= date);
}

function buildMonthlyStressInsights(dates, phaseSeries, events) {
    const candidates = [];
    const completeDayIndexes = getCompleteDayIndexes(phaseSeries, dates);
    const recentStart = Math.max(0, dates.length - 7);
    const previousStart = Math.max(0, dates.length - 14);
    const recentIndexes = completeDayIndexes.filter(index => index >= recentStart);
    const previousIndexes = completeDayIndexes.filter(
        index => index >= previousStart && index < recentStart
    );
    const recentPhaseStats = MONTHLY_PHASES.map(phase => {
        const values = phaseSeries.get(phase.key) || [];
        return {
            phase,
            recent: getPhaseEntries(values, dates, recentIndexes),
            previous: getPhaseEntries(values, dates, previousIndexes),
        };
    });

    function addCandidate(type, text, score, phaseKey = null) {
        candidates.push({ type, text, score, phaseKey });
    }

    const eligiblePhases = recentPhaseStats
        .map(stat => ({ ...stat, average: getMean(stat.recent.map(entry => entry.result.average)) }))
        .filter(stat => stat.average !== null && stat.recent.length >= 3);

    if (eligiblePhases.length >= 3) {
        const lowest = Math.min(...eligiblePhases.map(stat => stat.average));
        const highest = Math.max(...eligiblePhases.map(stat => stat.average));
        eligiblePhases.forEach(stat => {
            if (stat.average === lowest) {
                addCandidate(
                    'lowest-phase',
                    `In der ${stat.phase.label}-Phase war dein Stress in den letzten 7 Tagen im Schnitt am niedrigsten (${Math.round(stat.average)}/100).`,
                    92,
                    stat.phase.key
                );
            }
            if (stat.average === highest) {
                addCandidate(
                    'highest-phase',
                    `In der ${stat.phase.label}-Phase war dein Stress in den letzten 7 Tagen im Schnitt am höchsten (${Math.round(stat.average)}/100).`,
                    72,
                    stat.phase.key
                );
            }
        });
    }

    // Ten independent checks across five phases form the 50-case phase insight pool.
    recentPhaseStats.forEach(stat => {
        const recentValues = stat.recent.map(entry => entry.result.average);
        const previousValues = stat.previous.map(entry => entry.result.average);
        const recentAverage = getMean(recentValues);
        const previousAverage = getMean(previousValues);

        if (recentValues.length >= 3 && previousValues.length >= 3) {
            const delta = recentAverage - previousAverage;
            const amount = Math.round(Math.abs(delta));
            if (delta <= -5) {
                addCandidate(
                    'week-improved',
                    `Der Stress in der ${stat.phase.label}-Phase ist gegenüber den vorherigen 7 Tagen um etwa ${amount} Punkte gesunken.`,
                    90,
                    stat.phase.key
                );
            } else if (delta >= 5) {
                addCandidate(
                    'week-increased',
                    `Der Stress in der ${stat.phase.label}-Phase ist gegenüber den vorherigen 7 Tagen um etwa ${amount} Punkte gestiegen.`,
                    89,
                    stat.phase.key
                );
            } else if (Math.abs(delta) <= 2) {
                addCandidate(
                    'week-stable',
                    `Der Stress in der ${stat.phase.label}-Phase blieb im Wochenvergleich weitgehend stabil (Ø ${Math.round(recentAverage)}/100).`,
                    48,
                    stat.phase.key
                );
            }
        }

        if (recentValues.length >= 4) {
            const splitIndex = Math.ceil(recentValues.length / 2);
            const firstHalf = getMean(recentValues.slice(0, splitIndex));
            const secondHalf = getMean(recentValues.slice(splitIndex));
            const trendDelta = secondHalf - firstHalf;
            if (trendDelta <= -5) {
                addCandidate(
                    'recent-decrease',
                    `Der Stress in der ${stat.phase.label}-Phase nimmt innerhalb der letzten Woche ab.`,
                    83,
                    stat.phase.key
                );
            } else if (trendDelta >= 5) {
                addCandidate(
                    'recent-increase',
                    `Der Stress in der ${stat.phase.label}-Phase nimmt innerhalb der letzten Woche zu.`,
                    84,
                    stat.phase.key
                );
            }

            const variance = getMean(recentValues.map(value => (value - recentAverage) ** 2));
            if (variance !== null && Math.sqrt(variance) <= 6) {
                addCandidate(
                    'consistent',
                    `Die Werte in der ${stat.phase.label}-Phase waren zuletzt recht konstant (Ø ${Math.round(recentAverage)}/100).`,
                    58,
                    stat.phase.key
                );
            }
        }

        const eventValues = stat.recent
            .filter(entry => getEventsForDate(entry.date, events).length > 0)
            .map(entry => entry.result.average);
        const noEventValues = stat.recent
            .filter(entry => getEventsForDate(entry.date, events).length === 0)
            .map(entry => entry.result.average);
        if (eventValues.length >= 2 && noEventValues.length >= 2) {
            const eventDelta = getMean(eventValues) - getMean(noEventValues);
            if (eventDelta <= -5) {
                addCandidate(
                    'event-lower',
                    `An Tagen mit Kalendereinträgen war dein Stress in der ${stat.phase.label}-Phase im Schnitt niedriger.`,
                    76,
                    stat.phase.key
                );
            } else if (eventDelta >= 5) {
                addCandidate(
                    'event-higher',
                    `An Tagen mit Kalendereinträgen war dein Stress in der ${stat.phase.label}-Phase im Schnitt höher.`,
                    77,
                    stat.phase.key
                );
            }
        }
    });

    const dailyAverages = completeDayIndexes.map(index => {
        const date = dates[index];
        const values = MONTHLY_PHASES
            .map(phase => (phaseSeries.get(phase.key) || [])[index])
            .map(result => result.average);
        return { date, index, average: getMean(values), phaseCount: values.length };
    });
    const recentDailyAverages = dailyAverages.filter(day => day.index >= recentStart);

    if (recentDailyAverages.length > 0) {
        const lowestDay = recentDailyAverages.reduce(
            (lowest, day) => day.average < lowest.average ? day : lowest
        );
        const eventTitles = [...new Set(
            getEventsForDate(lowestDay.date, events)
                .map(event => event.title)
                .filter(Boolean)
        )].slice(0, 3);
        const eventNote = eventTitles.length > 0
            ? ` An diesem Tag waren Termine eingetragen: ${eventTitles.join(', ')}.`
            : '';
        addCandidate(
            'lowest-day',
            `Der niedrigste Tagesdurchschnitt der letzten 7 Tage lag am ${formatInsightDate(lowestDay.date)} bei ${Math.round(lowestDay.average)}/100 (über alle ${lowestDay.phaseCount} vollständigen Phasen).${eventNote}`,
            100
        );

        const highestDay = recentDailyAverages.reduce(
            (highest, day) => day.average > highest.average ? day : highest
        );
        if (highestDay.date !== lowestDay.date) {
            addCandidate(
                'highest-day',
                `Der höchste Tagesdurchschnitt der letzten 7 Tage lag am ${formatInsightDate(highestDay.date)} bei ${Math.round(highestDay.average)}/100.`,
                55
            );
        }
    }

    const previousDailyAverages = dailyAverages.filter(
        day => day.index >= previousStart && day.index < recentStart
    );
    if (recentDailyAverages.length >= 3 && previousDailyAverages.length >= 3) {
        const delta = getMean(recentDailyAverages.map(day => day.average)) -
            getMean(previousDailyAverages.map(day => day.average));
        if (delta >= 4 || delta <= -4) {
            addCandidate(
                'overall-week-change',
                `Der durchschnittliche Stress über die gemessenen Phasen ist in den letzten 7 Tagen um etwa ${Math.round(Math.abs(delta))} Punkte ${delta > 0 ? 'gestiegen' : 'gesunken'}.`,
                91
            );
        } else if (Math.abs(delta) <= 2) {
            addCandidate(
                'overall-week-stable',
                'Der durchschnittliche Stress über die gemessenen Phasen blieb im Wochenvergleich ungefähr stabil.',
                49
            );
        }
    }

    candidates.sort((first, second) => second.score - first.score);
    const selected = [];
    const phaseCounts = new Map();
    let globalCount = 0;
    candidates.forEach(candidate => {
        if (selected.length >= 6) return;
        if (candidate.phaseKey) {
            const count = phaseCounts.get(candidate.phaseKey) || 0;
            if (count >= 2) return;
            phaseCounts.set(candidate.phaseKey, count + 1);
        } else {
            if (globalCount >= 2) return;
            globalCount += 1;
        }
        selected.push(candidate);
    });

    return selected.map(candidate => candidate.text);
}

function renderMonthlyPhaseInsights(dates, phaseSeries, events) {
    const list = document.getElementById('monthly-phase-insights-list');
    list.replaceChildren();

    const insights = buildMonthlyStressInsights(dates, phaseSeries, events);
    if (insights.length === 0) {
        const item = document.createElement('li');
        item.textContent = 'Für belastbare Hinweise liegen noch nicht genügend gemessene Werte vor.';
        list.appendChild(item);
        return;
    }

    insights.forEach(text => {
        const item = document.createElement('li');
        item.textContent = text;
        list.appendChild(item);
    });
}

function calendarColorAtIndex(index) {
    const safeIndex = Math.max(index, 0);
    if (safeIndex < MONTHLY_CALENDAR_COLORS.length) {
        return MONTHLY_CALENDAR_COLORS[safeIndex];
    }

    const hue = (safeIndex * 137.508) % 360;
    return `hsl(${hue.toFixed(1)} 78% 66%)`;
}

function getMonthlyCalendarColors() {
    const colors = new Map();
    const usedColors = new Set();

    monthlyCalendars.forEach(calendar => {
        const name = String(calendar.name || '').trim().toLowerCase();
        const color = name === 'work'
            ? '#3b82f6'
            : name === 'health'
                ? '#f472b6'
                : null;
        if (color && !usedColors.has(color)) {
            colors.set(calendar.id, color);
            usedColors.add(color);
        }
    });

    let colorIndex = 0;
    monthlyCalendars.forEach(calendar => {
        if (colors.has(calendar.id)) return;

        let color;
        do {
            color = calendarColorAtIndex(colorIndex);
            colorIndex += 1;
        } while (usedColors.has(color));

        colors.set(calendar.id, color);
        usedColors.add(color);
    });

    return colors;
}

function calendarEventTooltip(event) {
    if (event.all_day) {
        return `${event.title}\n${event.calendar_name} · All day`;
    }

    const start = new Date(event.start);
    const end = new Date(event.end);
    const formatTime = value => value.toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
    });
    return `${event.title}\n${event.calendar_name} · ${formatTime(start)}–${formatTime(end)}`;
}

function renderCalendarFlags(heatmap, dates, events) {
    const colors = getMonthlyCalendarColors();
    const label = document.createElement('div');
    label.className = 'phase-row-label monthly-calendar-day-label';
    label.textContent = 'Events';
    heatmap.appendChild(label);

    dates.forEach(date => {
        const dayCell = document.createElement('div');
        dayCell.className = 'monthly-calendar-day';
        dayCell.setAttribute('role', 'gridcell');

        const dayEvents = events.filter(
            event => event.start_date <= date && event.end_date >= date
        );
        dayCell.setAttribute('aria-label', `${date}: ${dayEvents.length} calendar event(s)`);

        dayEvents.slice(0, 3).forEach(event => {
            const flag = document.createElement('button');
            flag.type = 'button';
            flag.className = 'calendar-event-flag';
            flag.style.setProperty(
                '--calendar-color',
                colors.get(event.calendar_id) || calendarColorAtIndex(0)
            );
            flag.title = calendarEventTooltip(event);
            flag.setAttribute('aria-label', calendarEventTooltip(event).replace(/\n/g, ', '));
            dayCell.appendChild(flag);
        });

        if (dayEvents.length > 3) {
            const more = document.createElement('span');
            more.className = 'calendar-event-more';
            more.textContent = `+${dayEvents.length - 3}`;
            more.title = dayEvents.slice(3).map(calendarEventTooltip).join('\n\n');
            dayCell.appendChild(more);
        }

        heatmap.appendChild(dayCell);
    });
}

function renderMonthlyPhaseHeatmap(dates, dailyData, sleepScores, events = []) {
    const heatmap = document.getElementById('monthly-phase-heatmap');
    const summary = document.getElementById('monthly-phase-summary');
    const phaseSeries = new Map();
    const phaseCells = new Map();
    heatmap.replaceChildren();
    summary.replaceChildren();

    renderCalendarFlags(heatmap, dates, events);

    const dateAxisLabel = document.createElement('div');
    dateAxisLabel.className = 'phase-row-label';
    dateAxisLabel.textContent = 'Date';
    heatmap.appendChild(dateAxisLabel);
    dates.forEach((date, index) => {
        const header = document.createElement('div');
        header.className = 'phase-date-header';
        header.textContent = index % 3 === 0
            ? date.slice(8)
            : '';
        header.title = date;
        heatmap.appendChild(header);
    });

    const heatmapPhases = MONTHLY_PHASES
        .filter(phase => phase.key !== 'sleep')
        .concat(MONTHLY_PHASES.filter(phase => phase.key === 'sleep'));
    heatmapPhases.forEach(phase => {
        const label = document.createElement('div');
        label.className = 'phase-row-label';
        label.textContent = phase.label;
        label.title = `${phase.label}: ${getPhaseTimeSpan(phase)}`;
        label.setAttribute('aria-label', `${phase.label}, ${getPhaseTimeSpan(phase)}`);
        heatmap.appendChild(label);

        const observedValues = dates.map((date, dateIndex) => {
            const nextRecords = dailyData[dateIndex + 1];
            return collectPhaseValues(dailyData[dateIndex], nextRecords, phase);
        });
        const rowValues = observedValues;
        phaseSeries.set(phase.key, rowValues);

        const rowCells = [];
        rowValues.forEach((result, dateIndex) => {
            const date = dates[dateIndex];
            const cell = document.createElement('div');
            cell.className = 'phase-cell';
            cell.setAttribute('role', 'gridcell');

            if (result) {
                cell.style.backgroundColor = getPhaseHeatmapColor(result.average);
                cell.textContent = Math.round(result.average);
                cell.title =
                    `${date} · ${phase.label}\n` +
                    `Average stress: ${result.average}/100\n` +
                    `Measured data coverage: ${result.coverage}% · ${result.readings} readings`;
                cell.setAttribute(
                    'aria-label',
                    `${date}, ${phase.label}, average stress ${result.average}, ` +
                    `measured data coverage ${result.coverage} percent`
                );
            } else {
                cell.classList.add('is-empty');
                cell.title = `${date} · ${phase.label}\nNo complete phase data`;
                cell.setAttribute('aria-label', `${date}, ${phase.label}, no complete phase data`);
            }
            rowCells.push(cell);
            heatmap.appendChild(cell);
        });
        phaseCells.set(phase.key, rowCells);
    });

    const sleepScoreLabel = document.createElement('div');
    sleepScoreLabel.className = 'phase-row-label';
    sleepScoreLabel.textContent = 'Sleep Score (%)';
    heatmap.appendChild(sleepScoreLabel);
    dates.forEach(date => {
        const scoreCell = document.createElement('div');
        scoreCell.className = 'sleep-score-value';
        scoreCell.setAttribute('role', 'gridcell');
        const score = sleepScores.get(date);

        if (score !== undefined) {
            const category = getSleepScoreCategory(score);
            scoreCell.classList.add(`is-${category}`);
            scoreCell.textContent = category === 'excellent' ? '★' : String(score);
            scoreCell.title = `${date} · Sleep Score: ${score}%`;
            scoreCell.setAttribute(
                'aria-label',
                `${date}, ${category} sleep score, ${score} percent`
            );
        } else {
            scoreCell.setAttribute('aria-label', `${date}, no sleep score available`);
        }
        heatmap.appendChild(scoreCell);
    });

    const completeDayIndexes = getCompleteDayIndexes(phaseSeries, dates);
    ['sleep', 'meditation', 'morning', 'afternoon', 'evening'].forEach(phaseKey => {
        const values = phaseSeries.get(phaseKey);
        const cells = phaseCells.get(phaseKey);
        const lowestIndexes = getLowestPhaseDayIndexes(values, completeDayIndexes);

        lowestIndexes.forEach(index => {
            cells[index].classList.add('is-phase-minimum');
            cells[index].title += '\nAmong the 3 lowest stress values for this phase';
            cells[index].setAttribute(
                'aria-label',
                `${cells[index].getAttribute('aria-label')}, one of this phase's three lowest stress values`
            );
        });
    });

    const recentStart = Math.max(0, dates.length - 7);
    const previousStart = Math.max(0, dates.length - 14);
    MONTHLY_PHASES.forEach(phase => {
        const rowValues = phaseSeries.get(phase.key);
        const recentValues = completeDayIndexes
            .filter(index => index >= recentStart)
            .map(index => rowValues[index]);
        const previousValues = completeDayIndexes
            .filter(index => index >= previousStart && index < recentStart)
            .map(index => rowValues[index]);
        const recentAverage = averagePhaseValues(recentValues);
        const previousAverage = averagePhaseValues(previousValues);

        const summaryRow = document.createElement('div');
        summaryRow.className = 'phase-summary-row';
        summaryRow.dataset.phase = phase.key;
        summaryRow.innerHTML = `
            <span>${phase.label}</span>
            <strong class="phase-summary-average">${
                recentAverage === null ? '--' : `${Math.round(recentAverage)}`
            }</strong>
        `;

        const trend = document.createElement('span');
        trend.className = 'phase-summary-trend';
        if (recentAverage !== null && previousAverage !== null) {
            const delta = Math.round(recentAverage - previousAverage);
            trend.textContent = delta === 0 ? '0' : `${delta > 0 ? '+' : ''}${delta}`;
            trend.title = 'Change versus the previous 7-day window, using complete days only';
            trend.classList.add(delta < 0 ? 'improved' : delta > 0 ? 'worsened' : 'neutral');
        } else {
            trend.textContent = '—';
            trend.className = 'phase-summary-trend neutral';
        }

        summaryRow.appendChild(trend);
        summaryRow.dataset.summary = 'true';
        summary.appendChild(summaryRow);
    });

    const title = document.createElement('p');
    title.className = 'phase-summary-title';
    title.textContent = '7-day average · trend (complete days)';
    summary.prepend(title);
    renderMonthlyPhaseInsights(dates, phaseSeries, events);
}

showMonthlyStressView(true);
