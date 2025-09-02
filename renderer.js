// renderer.js
const BACKEND_URL = 'http://localhost:3001'; // Base URL

// Login Function
document.getElementById('login-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = document.getElementById('login-email').value;
  const password = document.getElementById('login-password').value;
  
  try {
    const response = await axios.post(`${BACKEND_URL}/api/auth/login`, { email, password });
    if (response.data.success) {
      localStorage.setItem('authToken', response.data.token);
      localStorage.setItem('user', JSON.stringify(response.data.user));
      window.location.href = 'main-app.html';
    }
  } catch (error) {
    document.getElementById('error-message').textContent = error.response?.data?.error || 'Login failed';
  }
});

// Register Function
document.getElementById('register-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = document.getElementById('register-email').value;
  const username = document.getElementById('register-username').value;
  const password = document.getElementById('register-password').value;
  
  try {
    const response = await axios.post(`${BACKEND_URL}/api/auth/register`, { email, username, password });
    if (response.data.success) {
      localStorage.setItem('authToken', response.data.token);
      localStorage.setItem('user', JSON.stringify(response.data.user));
      window.location.href = 'main-app.html';
    }
  } catch (error) {
    document.getElementById('error-message').textContent = error.response?.data?.error || 'Registration failed';
  }
});

// Logout Function
async function logout() {
  const token = localStorage.getItem('authToken');
  try {
    await axios.post(`${BACKEND_URL}/api/auth/logout`, {}, {
      headers: { Authorization: `Bearer ${token}` }
    });
    localStorage.clear();
    window.location.href = 'login.html';
  } catch (error) {
    console.error('Logout failed', error);
  }
}