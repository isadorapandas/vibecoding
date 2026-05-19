const CLIENT_ID = '534986216898-v3ia61obik8o2fc3gl9b3sfgesvsfqqf.apps.googleusercontent.com';
const DISCOVERY_DOCS = [
  'https://www.googleapis.com/discovery/v1/apis/gmail/v1/rest',
  'https://www.googleapis.com/discovery/v1/apis/calendar/v3/rest',
  'https://people.googleapis.com/$discovery/rest?version=v1',
  'https://tasks.googleapis.com/$discovery/rest?version=v1'
];
const SCOPES = 'https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/userinfo.profile https://www.googleapis.com/auth/tasks.readonly';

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
const tasksCountEl = document.getElementById('tasks-count');
const tasksSubEl = document.getElementById('tasks-sub');
const agendaListEl = document.getElementById('agenda-list');
const userAvatarEl = document.getElementById('user-avatar');
const upcomingAgendaContainerEl = document.getElementById('upcoming-agenda-container');

let emailChart;
let currentChartLabels = [];
let currentChartData = [];

// Inicialização do Tema
const savedTheme = localStorage.getItem('dashboard_theme') || 'dark';
if (savedTheme === 'light') {
  document.documentElement.setAttribute('data-theme', 'light');
}

const btnThemeToggle = document.getElementById('btn-theme-toggle');
if (btnThemeToggle) {
  btnThemeToggle.addEventListener('click', () => {
    const isLight = document.documentElement.getAttribute('data-theme') === 'light';
    const newTheme = isLight ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', newTheme);
    localStorage.setItem('dashboard_theme', newTheme);
    // Re-renderiza o gráfico para atualizar cores
    if (currentChartLabels.length > 0) {
      renderChart(currentChartLabels, currentChartData);
    }
  });
}

// Formatando a data atual
const today = new Date();
const options = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' };
currentDateEl.textContent = today.toLocaleDateString('pt-BR', options);

const currentTimeEl = document.getElementById('current-time');
if (currentTimeEl) {
  currentTimeEl.textContent = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  setInterval(() => {
    currentTimeEl.textContent = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  }, 1000);
}

// Chamado pelo script do GAPI no HTML
window.gapiLoaded = function () {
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
window.gsiLoaded = function () {
  tokenClient = google.accounts.oauth2.initTokenClient({
    client_id: CLIENT_ID,
    scope: SCOPES,
    callback: (tokenResponse) => {
      if (tokenResponse.error !== undefined) {
        throw (tokenResponse);
      }
      localStorage.setItem('dashboard_gapi_token', JSON.stringify(tokenResponse));
      handleLoginSuccess();
    },
  });
  gsiInited = true;
  maybeEnableButtons();
};

function maybeEnableButtons() {
  if (gapiInited && gsiInited) {
    const savedToken = localStorage.getItem('dashboard_gapi_token');
    if (savedToken) {
      try {
        const tokenObj = JSON.parse(savedToken);
        gapi.client.setToken(tokenObj);
        handleLoginSuccess();
        return; // Pula a habilitação do botão e vai direto pro dashboard
      } catch (e) {
        console.error('Erro ao restaurar sessão', e);
        localStorage.removeItem('dashboard_gapi_token');
      }
    }

    btnLogin.innerHTML = btnLogin.innerHTML.replace('Carregando Google Sign-In...', 'Entrar com Google');
    btnLogin.disabled = false;
  }
}

btnLogin.addEventListener('click', () => {
  tokenClient.requestAccessToken({ prompt: 'consent' });
});

btnLogout.addEventListener('click', () => {
  const token = gapi.client.getToken();
  if (token !== null) {
    google.accounts.oauth2.revoke(token.access_token, () => {
      gapi.client.setToken('');
      localStorage.removeItem('dashboard_gapi_token');
      showLoginScreen();
    });
  } else {
    localStorage.removeItem('dashboard_gapi_token');
    showLoginScreen();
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

  agendaListEl.innerHTML = '';
  if (upcomingAgendaContainerEl) {
    upcomingAgendaContainerEl.innerHTML = `
      <div class="agenda-item agenda-item--loading">
        Buscando próximos dias...
      </div>
    `;
  }

  try {
    await Promise.all([
      fetchUserProfile(),
      fetchUnreadEmails(),
      fetchWeeklyEmailsAndRenderChart()
    ]);

    // Renderiza agenda serialmente
    await fetchTodayMeetings();
    await fetchTasks();
    await fetchAndRenderUpcomingAgenda();

    if (agendaListEl.children.length === 0) {
      agendaListEl.innerHTML = '<li class="agenda-item agenda-item--loading">Nenhum evento ou tarefa pendente</li>';
    }

    statusText.textContent = "Dados atualizados com sucesso";
  } catch (err) {
    console.error('Erro ao buscar dados:', err);
    statusText.textContent = "Erro ao buscar dados. Tente novamente.";
  }
}

async function fetchUserProfile() {
  const hour = new Date().getHours();
  let greeting = 'Boa noite';
  if (hour >= 5 && hour < 12) greeting = 'Bom dia';
  else if (hour >= 12 && hour < 18) greeting = 'Boa tarde';

  const greetingTitleEl = document.getElementById('greeting-title');
  let firstName = '';

  try {
    const token = gapi.client.getToken();
    const response = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${token.access_token}` }
    });

    if (response.ok) {
      const person = await response.json();

      if (person.given_name || person.name) {
        firstName = person.given_name || person.name.split(' ')[0];
      }

      if (person.picture) {
        userAvatarEl.src = person.picture;
        userAvatarEl.style.display = 'block';
      }
    } else {
      console.warn("Userinfo fetch failed", response.status);
    }
  } catch (e) {
    console.warn("Could not fetch profile", e);
  }

  if (greetingTitleEl) {
    if (firstName) {
      greetingTitleEl.textContent = `${greeting}, ${firstName}!`;
    } else {
      greetingTitleEl.textContent = `${greeting}!`;
    }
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

  if (events.length === 0) {
    nextMeetingEl.textContent = "sem eventos hoje";
    return;
  }

  let nextEvent = null;
  const now = new Date();

  events.forEach((event) => {
    const start = event.start.dateTime || event.start.date;
    const startDate = new Date(start);
    const timeString = event.start.dateTime ? startDate.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : 'Dia todo';

    if (!nextEvent && startDate > now) {
      nextEvent = event;
    }

    let durationStr = "";
    if (event.end && event.end.dateTime && event.start.dateTime) {
      const durationMs = new Date(event.end.dateTime) - startDate;
      const durationMins = Math.round(durationMs / 60000);
      if (durationMins >= 60) {
        const hrs = Math.floor(durationMins / 60);
        const mins = durationMins % 60;
        durationStr = mins > 0 ? `${hrs}h ${mins}min` : `${hrs} hora${hrs > 1 ? 's' : ''}`;
      } else {
        durationStr = `${durationMins} min`;
      }
    }

    const li = document.createElement('li');
    li.className = 'agenda-item';
    li.innerHTML = `
      <span class="agenda-item__icon" aria-hidden="true">📆</span>
      <span class="agenda-item__time" style="min-width: 4rem;">${timeString}</span>
      <div class="agenda-item__body">
        <p class="agenda-item__title">${event.summary || 'Sem título'}</p>
        ${durationStr ? `<p class="agenda-item__duration">${durationStr}</p>` : ''}
      </div>
      <span class="agenda-item__badge">Evento</span>
    `;
    agendaListEl.appendChild(li);
  });

  if (nextEvent) {
    const nextTime = new Date(nextEvent.start.dateTime).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    nextMeetingEl.textContent = `próximo às ${nextTime}`;
  } else {
    nextMeetingEl.textContent = "nenhum evento restante";
  }
}

async function fetchTasks() {
  try {
    const tasklists = await gapi.client.tasks.tasklists.list();
    if (!tasklists.result.items || tasklists.result.items.length === 0) {
      tasksCountEl.textContent = '0';
      tasksSubEl.textContent = 'nenhuma lista de tarefas';
      return;
    }

    // Pegar a lista principal (geralmente a primeira ou default)
    const defaultList = tasklists.result.items[0];

    const tasksResponse = await gapi.client.tasks.tasks.list({
      tasklist: defaultList.id,
      showCompleted: false, // apenas pendentes
      showHidden: false
    });

    const tasks = tasksResponse.result.items || [];
    tasksCountEl.textContent = tasks.length;

    // Calcular tarefas com prazo de hoje e adicionar na agenda
    const todayStr = new Date().toISOString().split('T')[0];
    let dueToday = 0;

    tasks.forEach(task => {
      if (task.due && task.due.startsWith(todayStr)) {
        dueToday++;
        const timeString = 'Hoje';

        const li = document.createElement('li');
        li.className = 'agenda-item';
        li.innerHTML = `
          <span class="agenda-item__icon" aria-hidden="true">📌</span>
          <span class="agenda-item__time" style="min-width: 4rem;">${timeString}</span>
          <div class="agenda-item__body">
            <p class="agenda-item__title">${task.title || 'Sem título'}</p>
            ${task.notes ? `<p class="agenda-item__duration">${task.notes}</p>` : ''}
          </div>
          <span class="agenda-item__badge agenda-item__badge--task">Tarefa</span>
        `;
        agendaListEl.appendChild(li);
      }
    });

    if (dueToday > 0) {
      tasksSubEl.textContent = `${dueToday} com prazo hoje`;
    } else {
      tasksSubEl.textContent = "nenhuma com prazo hoje";
    }

  } catch (err) {
    console.error("Erro ao buscar tarefas", err);
    tasksCountEl.textContent = "!";
    tasksSubEl.textContent = "erro ao carregar";
  }
}

async function fetchAndRenderUpcomingAgenda() {
  if (!upcomingAgendaContainerEl) return;

  if (!gapi.client.calendar) {
    console.warn("Calendar API não carregada.");
    upcomingAgendaContainerEl.innerHTML = `
      <div class="agenda-item agenda-item--loading" style="color: var(--accent-rose);">
        API do Calendar não disponível.
      </div>
    `;
    return;
  }

  // 1. Gerar os próximos 7 dias (começando amanhã)
  const upcomingDays = [];
  for (let i = 1; i <= 7; i++) {
    const d = new Date();
    d.setDate(d.getDate() + i);
    d.setHours(0, 0, 0, 0);
    upcomingDays.push(d);
  }

  // Função auxiliar para obter YYYY-MM-DD no fuso horário local
  const getLocalDateStr = (date) => {
    const yyyy = date.getFullYear();
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const dd = String(date.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  };

  const startOfUpcoming = new Date(upcomingDays[0]);
  startOfUpcoming.setHours(0, 0, 0, 0);
  const endOfUpcoming = new Date(upcomingDays[6]);
  endOfUpcoming.setHours(23, 59, 59, 999);

  try {
    // 2. Buscar Eventos
    const eventsResponse = await gapi.client.calendar.events.list({
      'calendarId': 'primary',
      'timeMin': startOfUpcoming.toISOString(),
      'timeMax': endOfUpcoming.toISOString(),
      'showDeleted': false,
      'singleEvents': true,
      'maxResults': 100,
      'orderBy': 'startTime'
    });
    const events = eventsResponse.result.items || [];

    // 3. Buscar Tarefas
    let tasks = [];
    if (gapi.client.tasks) {
      try {
        const tasklists = await gapi.client.tasks.tasklists.list();
        if (tasklists.result.items && tasklists.result.items.length > 0) {
          const defaultList = tasklists.result.items[0];
          const tasksResponse = await gapi.client.tasks.tasks.list({
            tasklist: defaultList.id,
            showCompleted: false,
            showHidden: false
          });
          tasks = tasksResponse.result.items || [];
        }
      } catch (err) {
        console.error("Erro ao buscar tarefas para próximos dias", err);
      }
    } else {
      console.warn("Tasks API não carregada.");
    }

    // 4. Limpar o container de carregamento
    upcomingAgendaContainerEl.innerHTML = '';

    // Função auxiliar para associar eventos a uma string de data local YYYY-MM-DD
    const getEventLocalDateStr = (event) => {
      if (!event.start) return '';
      if (event.start.date) return event.start.date;
      if (event.start.dateTime) return getLocalDateStr(new Date(event.start.dateTime));
      return '';
    };

    // 5. Renderizar dia por dia
    upcomingDays.forEach(day => {
      const dayStr = getLocalDateStr(day);
      const dayLabel = day.toLocaleDateString('pt-BR', { weekday: 'long' });
      const dateLabel = day.toLocaleDateString('pt-BR', { day: 'numeric', month: 'long' });

      // Filtrar eventos e tarefas desse dia específico
      const dayEvents = events.filter(event => getEventLocalDateStr(event) === dayStr);
      const dayTasks = tasks.filter(task => task.due && task.due.startsWith(dayStr));

      // Criar o container do grupo do dia
      const dayGroup = document.createElement('div');
      dayGroup.className = 'upcoming-day-group';

      // Cabeçalho do dia
      dayGroup.innerHTML = `
        <div class="upcoming-day-header">
          <span class="upcoming-day-title">${dayLabel}</span>
          <span class="upcoming-day-date">${dateLabel}</span>
        </div>
      `;

      if (dayEvents.length === 0 && dayTasks.length === 0) {
        // Dia sem compromissos
        const emptyEl = document.createElement('div');
        emptyEl.className = 'upcoming-empty-day';
        emptyEl.textContent = 'Sem compromissos';
        dayGroup.appendChild(emptyEl);
      } else {
        // Lista de compromissos para esse dia
        const listEl = document.createElement('ul');
        listEl.className = 'agenda-list';

        // Renderizar eventos
        dayEvents.forEach(event => {
          if (!event.start) return;
          const start = event.start.dateTime || event.start.date;
          const startDate = new Date(start);
          const timeString = event.start.dateTime ? startDate.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : 'Dia todo';

          let durationStr = "";
          if (event.end && event.end.dateTime && event.start.dateTime) {
            const durationMs = new Date(event.end.dateTime) - startDate;
            const durationMins = Math.round(durationMs / 60000);
            if (durationMins >= 60) {
              const hrs = Math.floor(durationMins / 60);
              const mins = durationMins % 60;
              durationStr = mins > 0 ? `${hrs}h ${mins}min` : `${hrs} hora${hrs > 1 ? 's' : ''}`;
            } else {
              durationStr = `${durationMins} min`;
            }
          }

          const li = document.createElement('li');
          li.className = 'agenda-item';
          li.innerHTML = `
            <span class="agenda-item__icon" aria-hidden="true">📆</span>
            <span class="agenda-item__time" style="min-width: 4rem;">${timeString}</span>
            <div class="agenda-item__body">
              <p class="agenda-item__title">${event.summary || 'Sem título'}</p>
              ${durationStr ? `<p class="agenda-item__duration">${durationStr}</p>` : ''}
            </div>
            <span class="agenda-item__badge">Evento</span>
          `;
          listEl.appendChild(li);
        });

        // Renderizar tarefas
        dayTasks.forEach(task => {
          const li = document.createElement('li');
          li.className = 'agenda-item';
          li.innerHTML = `
            <span class="agenda-item__icon" aria-hidden="true">📌</span>
            <span class="agenda-item__time" style="min-width: 4rem;">Dia todo</span>
            <div class="agenda-item__body">
              <p class="agenda-item__title">${task.title || 'Sem título'}</p>
              ${task.notes ? `<p class="agenda-item__duration">${task.notes}</p>` : ''}
            </div>
            <span class="agenda-item__badge agenda-item__badge--task">Tarefa</span>
          `;
          listEl.appendChild(li);
        });

        dayGroup.appendChild(listEl);
      }

      upcomingAgendaContainerEl.appendChild(dayGroup);
    });

  } catch (err) {
    console.error("Erro ao carregar agenda dos próximos dias:", err);
    upcomingAgendaContainerEl.innerHTML = `
      <div class="agenda-item agenda-item--loading" style="color: var(--accent-rose);">
        Erro ao carregar próximos dias.
      </div>
    `;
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

    const q = `after:${dateQuery} before:${nextDateQuery} -in:sent`;
    promises.push(gapi.client.gmail.users.messages.list({
      'userId': 'me',
      'q': q,
      'maxResults': 500
    }));
  }

  const results = await Promise.all(promises);
  // Removemos o resultSizeEstimate pois ele é impreciso. Usamos o tamanho real da array de mensagens.
  const data = results.map(res => res.result.messages ? res.result.messages.length : 0);

  currentChartLabels = labels;
  currentChartData = data;
  renderChart(labels, data);
}

function renderChart(labels, data) {
  if (emailChart) {
    emailChart.destroy();
  }

  const rootStyles = getComputedStyle(document.documentElement);

  // Lê as variáveis CSS para uso no Chart
  let tealColor = rootStyles.getPropertyValue('--accent-teal').trim() || '#3ecfcf';
  let surfaceColor = rootStyles.getPropertyValue('--surface-2').trim() || '#1a1a2e';
  let textColor = rootStyles.getPropertyValue('--text-muted').trim() || '#7b7b9d';
  let titleColor = rootStyles.getPropertyValue('--text-primary').trim() || '#f0f0ff';

  // Extrai o rgb a partir do hex para o background em gradiente
  const hexToRgb = hex => {
    const match = hex.match(/\w\w/g);
    if (!match) return '62, 207, 207'; // fallback teal
    const [r, g, b] = match.map(x => parseInt(x, 16));
    return `${r}, ${g}, ${b}`;
  };
  const rgbTeal = hexToRgb(tealColor);

  const ctx = document.getElementById('emailChart').getContext('2d');
  const gradient = ctx.createLinearGradient(0, 0, 0, 200);
  gradient.addColorStop(0, `rgba(${rgbTeal}, 0.85)`);
  gradient.addColorStop(1, `rgba(${rgbTeal}, 0.15)`);

  emailChart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels,
      datasets: [{
        label: 'Emails',
        data,
        backgroundColor: gradient,
        borderColor: `rgba(${rgbTeal}, 0.9)`,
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
          backgroundColor: surfaceColor,
          borderColor: `rgba(${rgbTeal}, 0.3)`,
          borderWidth: 1,
          titleColor: titleColor,
          bodyColor: textColor,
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
