// Formål: fælles fetch()-hjælper til alle API-kald på både hotellets sider og admin.
// Sender cookies med på samme origin (credentials: 'same-origin') og sætter
// Content-Type: application/json ved requests med body. Alle fejl fra serveren
// har formen { error: "besked på dansk" }.

async function apiRequest(method, path, body, extraHeaders) {
  const options = {
    method: method,
    credentials: 'same-origin',
    headers: Object.assign({}, extraHeaders || {}),
  };

  if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(path, options);
  } catch (err) {
    const netError = new Error('Kunne ikke få forbindelse til serveren. Prøv igen.');
    netError.status = 0;
    throw netError;
  }

  // 204 No Content (fx logout) har ingen body.
  if (response.status === 204) {
    return null;
  }

  let data = null;
  try {
    data = await response.json();
  } catch (err) {
    data = null;
  }

  if (!response.ok) {
    const message = (data && data.error) || `Uventet fejl (HTTP ${response.status})`;
    const apiError = new Error(message);
    apiError.status = response.status;
    throw apiError;
  }

  return data;
}

// Viser en besked i et element med textContent (aldrig innerHTML, så XSS undgås).
function showMessage(element, text, type) {
  if (!element) {
    return;
  }
  element.textContent = text;
  element.className = `alert alert-${type}`;
  element.hidden = false;
}

function hideMessage(element) {
  if (!element) {
    return;
  }
  element.textContent = '';
  element.hidden = true;
}

window.OpallyApi = { apiRequest, showMessage, hideMessage };
