const CLIENT_ID = '534986216898-v3ia61obik8o2fc3gl9b3sfgesvsfqqf.apps.googleusercontent.com';
const DISCOVERY_DOCS = [
  'https://www.googleapis.com/discovery/v1/apis/gmail/v1/rest',
  'https://www.googleapis.com/discovery/v1/apis/calendar/v3/rest',
  'https://people.googleapis.com/$discovery/rest?version=v1'
];
const SCOPES = 'https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/userinfo.profile';

let tokenClient;
let gapiInited = false;
let gsiInited = false;

// Elementos do DOM
const btnLogin = document.getElementById('btn-login');
const btnLogout = document.getElementById('btn-logout');
const loginOverlay = document.getElementById('login-overlay');
const mainContent = document.getElementById('main-content');
const currentDateEl = document.getElementById('current-date');
const statusText = document.getElementById('status-text');

const unreadCountEl = document.getElementById('unread-count');
const unreadSubEl = document.getElementById('unread-sub');
const meetingsCountEl = document.getElementById('meetings-count');
const nextMeetingEl = document.getElementById('next-meeting');
const agendaListEl = document.getElementById('agenda-list');
const userAvatarEl = document.getElementById('user-avatar');

let emailChart;

// Formatando a data atual
const today = new Date();
const options = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' };
currentDateEl.textContent = today.toLocaleDateString('pt-BR', options);

// Chamado pelo script do GAPI no HTML
window.gapiLoaded = function() {
  gapi.load('client', initializeGapiClient);
};

async function initializeGapiClient() {
  await gapi.client.init({
    discoveryDocs: DISCOVERY_DOCS,
  });
  gapiInited = true;
  maybeEnableButtons();
}

// Chamado pelo script do GSI no HTML
window.gsiLoaded = function() {
  tokenClient = google.accounts.oauth2.initTokenClient({
    client_id: CLIENT_ID,
    scope: SCOPES,
    callback: (tokenResponse) => {
      if (tokenResponse.error !== undefined) {
        throw (tokenResponse);
      }
      handleLoginSuccess();
    },
  });
  gsiInited = true;
  maybeEnableButtons();
};

function maybeEnableButtons() {
  if (gapiInited && gsiInited) {
    btnLogin.innerHTML = btnLogin.innerHTML.replace('Carregando Google Sign-In...', 'Entrar com Google');
    btnLogin.disabled = false;
  }
}

btnLogin.addEventListener('click', () => {
  tokenClient.requestAccessToken({prompt: 'consent'});
});

btnLogout.addEventListener('click', () => {
  const token = gapi.client.getToken();
  if (token !== null) {
    google.accounts.oauth2.revoke(token.access_token, () => {
      gapi.client.setToken('');
      showLoginScreen();
    });
  }
});

function showLoginScreen() {
  loginOverlay.style.display = 'flex';
  mainContent.style.opacity = '0';
  setTimeout(() => { mainContent.style.display = 'none'; }, 500);
  statusText.textContent = "Aguardando login...";
}

async function handleLoginSuccess() {
  loginOverlay.style.display = 'none';
  mainContent.style.display = 'block';
  setTimeout(() => { mainContent.style.opacity = '1'; }, 50);
  statusText.textContent = "Sincronizando dados com o Google...";

  try {
    await Promise.all([
      fetchUserProfile(),
      fetchUnreadEmails(),
      fetchTodayMeetings(),
      fetchWeeklyEmailsAndRenderChart()
    ]);
    statusText.textContent = "Dados atualizados com sucesso";
  } catch (err) {
    console.error('Erro ao buscar dados:', err);
    statusText.textContent = "Erro ao buscar dados. Tente novamente.";
  }
}

async function fetchUserProfile() {
  try {
    const response = await gapi.client.people.people.get({
      resourceName: 'people/me',
      personFields: 'names,photos'
    });
    const person = response.result;
    if (person.photos && person.photos.length > 0) {
      userAvatarEl.src = person.photos[0].url;
      userAvatarEl.style.display = 'block';
    }
  } catch(e) {
    console.warn("Could not fetch profile", e);
  }
}

async function fetchUnreadEmails() {
  const response = await gapi.client.gmail.users.messages.list({
    'userId': 'me',
    'q': 'is:unread in:inbox'
  });
  const messages = response.result.messages || [];
  unreadCountEl.textContent = messages.length;
  unreadSubEl.textContent = "na caixa de entrada";
}

async function fetchTodayMeetings() {
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const endOfDay = new Date();
  endOfDay.setHours(23, 59, 59, 999);

  const response = await gapi.client.calendar.events.list({
    'calendarId': 'primary',
    'timeMin': startOfDay.toISOString(),
    'timeMax': endOfDay.toISOString(),
    'showDeleted': false,
    'singleEvents': true,
    'maxResults': 50,
    'orderBy': 'startTime'
  });

  const events = response.result.items || [];
  meetingsCountEl.textContent = events.length;

  agendaListEl.innerHTML = '';
  if (events.length === 0) {
    nextMeetingEl.textContent = "sem reuniões hoje";
    agendaListEl.innerHTML = '<li class="agenda-item" style="justify-content: center; color: var(--text-muted);">Nenhum evento para hoje</li>';
    return;
  }

  let nextEvent = null;
  const now = new Date();

  events.forEach((event) => {
    const start = event.start.dateTime || event.start.date;
    const startDate = new Date(start);
    const timeString = event.start.dateTime ? startDate.toLocaleTimeString('pt-BR', {hour: '2-digit', minute:'2-digit'}) : 'Dia todo';

    if (!nextEvent && startDate > now) {
      nextEvent = event;
    }

    let durationStr = "";
    if (event.end && event.end.dateTime && event.start.dateTime) {
       const durationMs = new Date(event.end.dateTime) - startDate;
       const durationMins = Math.round(durationMs / 60000);
       if(durationMins >= 60) {
         const hrs = Math.floor(durationMins / 60);
         const mins = durationMins % 60;
         durationStr = mins > 0 ? `${hrs}h ${mins}min` : `${hrs} hora${hrs>1?'s':''}`;
       } else {
         durationStr = `${durationMins} min`;
       }
    }

    const li = document.createElement('li');
    li.className = 'agenda-item';
    li.innerHTML = `
      <span class="agenda-item__icon" aria-hidden="true">📅</span>
      <span class="agenda-item__time" style="min-width: 4rem;">${timeString}</span>
      <div class="agenda-item__body">
        <p class="agenda-item__title">${event.summary || 'Sem título'}</p>
        ${durationStr ? `<p class="agenda-item__duration">${durationStr}</p>` : ''}
      </div>
      <span class="agenda-item__badge">Hoje</span>
    `;
    agendaListEl.appendChild(li);
  });

  if (nextEvent) {
    const nextTime = new Date(nextEvent.start.dateTime).toLocaleTimeString('pt-BR', {hour: '2-digit', minute:'2-digit'});
    nextMeetingEl.textContent = `próxima às ${nextTime}`;
  } else {
    nextMeetingEl.textContent = "nenhuma reunião restante";
  }
}

async function fetchWeeklyEmailsAndRenderChart() {
  const promises = [];
  const labels = [];

  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const dateQuery = `${yyyy}/${mm}/${dd}`;

    const shortLabel = d.toLocaleDateString('pt-BR', { weekday: 'short' });
    labels.push(shortLabel.replace('.', ''));

    const nextD = new Date(d);
    nextD.setDate(nextD.getDate() + 1);
    const nextY = nextD.getFullYear();
    const nextM = String(nextD.getMonth() + 1).padStart(2, '0');
    const nextDd = String(nextD.getDate()).padStart(2, '0');
    const nextDateQuery = `${nextY}/${nextM}/${nextDd}`;

    const q = `after:${dateQuery} before:${nextDateQuery}`;
    promises.push(gapi.client.gmail.users.messages.list({
      'userId': 'me',
      'q': q,
      'maxResults': 500
    }));
  }

  const results = await Promise.all(promises);
  const data = results.map(res => res.result.resultSizeEstimate || (res.result.messages ? res.result.messages.length : 0));

  renderChart(labels, data);
}

function renderChart(labels, data) {
  if (emailChart) {
    emailChart.destroy();
  }

  const ctx = document.getElementById('emailChart').getContext('2d');
  const gradient = ctx.createLinearGradient(0, 0, 0, 200);
  gradient.addColorStop(0,   'rgba(62, 207, 207, 0.85)');
  gradient.addColorStop(1,   'rgba(62, 207, 207, 0.15)');

  emailChart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels,
      datasets: [{
        label: 'Emails',
        data,
        backgroundColor: gradient,
        borderColor: 'rgba(62, 207, 207, 0.9)',
        borderWidth: 1,
        borderRadius: 8,
        borderSkipped: false,
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 900, easing: 'easeOutQuart' },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: '#1a1a2e',
          borderColor: 'rgba(62,207,207,0.3)',
          borderWidth: 1,
          titleColor: '#f0f0ff',
          bodyColor: '#7b7b9d',
          padding: 10,
          cornerRadius: 10,
          displayColors: false,
          callbacks: {
            title: (items) => items[0].label,
            label: (item) => `${item.raw} emails`,
          }
        }
      },
      scales: {
        x: {
          grid: { color: 'rgba(255,255,255,0.05)', drawBorder: false },
          ticks: { color: '#7b7b9d', font: { family: 'Outfit', size: 12, weight: '500' } },
          border: { display: false },
        },
        y: {
          grid: { color: 'rgba(255,255,255,0.05)', drawBorder: false },
          ticks: { color: '#7b7b9d', font: { family: 'Outfit', size: 11 }, stepSize: 5 },
          border: { display: false },
          beginAtZero: true,
        }
      }
    }
  });
}
