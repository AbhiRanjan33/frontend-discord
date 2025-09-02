const BACKEND_URL = 'http://localhost:3001'; // Base URL
let selectedServerId = null;
let selectedChannelId = null;
let selectedConversationId = null; // Track the selected DM conversation
let servers = []; // Store servers globally to access channel data
let socket;

// Global variables for voice session
let conversations = [];
let selectedRecipientId = null;
let selectedRecipientUsername = '';
let currentVoiceSessionId = null;
let peerConnections = new Map();
let localStream = null;
let screenStream = null;

 

// Initialize WebRTC peer connection configuration
const configuration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }]
};

document.addEventListener('DOMContentLoaded', async () => {
  const token = localStorage.getItem('authToken');
  if (!token) {
    console.warn('No token found, redirecting to login...');
    window.location.href = 'login.html';
    return;
  }

  // Fetch and store user profile
  await fetchUserProfile(token);

  const user = JSON.parse(localStorage.getItem('user') || '{}');
  updateUserDisplay(user);

  await fetchServers();

  const createForm = document.getElementById('create-server-form');
  if (createForm) {
    createForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      await createServer();
    });
  }

  // Initialize WebSocket
  socket = io('http://localhost:3001', {
    auth: { token }
  });

  socket.on('connect', () => {
    console.log('Connected to WebSocket');
  });

  socket.on('new-message', (message) => {
    if (message.channel && message.channel.toString() === selectedChannelId) {
      displayMessage(message);
    }
  });

  socket.on('message-edited', (data) => {
    if (selectedChannelId) {
      const message = document.getElementById(`message-${data._id}`);
      if (message) {
        message.querySelector('.content').textContent = data.content;
        const timestamp = message.querySelector('.timestamp');
        if (data.edited && !timestamp.textContent.includes('(edited)')) {
          timestamp.textContent += ' (edited)';
        }
      }
    }
  });

  socket.on('message-deleted', (data) => {
    if (selectedChannelId) {
      const message = document.getElementById(`message-${data._id}`);
      if (message) message.remove();
    }
  });

  socket.on('user-typing', (data) => {
    if (data.channelId === selectedChannelId) {
      showTypingIndicator(data.username);
    }
  });

  socket.on('user-stopped-typing', (data) => {
    if (data.channelId === selectedChannelId) {
      hideTypingIndicator();
    }
  });

  socket.on('friend-request-received', (data) => {
    console.log('New friend request received:', data); // Debug log
    const requestsList = document.getElementById('friend-requests');
    if (requestsList) {
      const item = document.createElement('div');
      item.className = 'request-item';
      item.innerHTML = `
        <img class="avatar" src="${data.request.from.avatar}" onerror="this.src='https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcTy1xykawc-SvbMIj-suZjw2OUmj8mGFvFPrA&s';">
        <span>${data.request.from.username}</span>
        <span class="status offline"></span>
        <button class="action-btn" onclick="acceptFriendRequest('${data.request._id}')">Accept</button>
        <button class="action-btn" style="background-color: #f04747;" onclick="declineFriendRequest('${data.request._id}')">Decline</button>
      `;
      requestsList.prepend(item); // Add new request at the top
    }
  });

  socket.on('dm-received', (data) => {
  console.log('DM received:', data);
  if (data.sender.id === selectedRecipientId || data.recipient.id === socket.userId) {
    displayDMMessage(data.message, data.sender);
  }
});

socket.on('dm-sent', (data) => {
  console.log('DM sent confirmation:', data);
  if (data.recipient.id === selectedRecipientId) {
    displayDMMessage(data.message, { _id: socket.userId, username: socket.username || localStorage.getItem('username') });
  }
});

socket.on('friend-status-updated', (data) => {
  console.log('Friend status updated:', data);
  const friendItem = document.querySelector(`.friend-item[data-user-id="${data.friendId}"] .status`);
  if (friendItem) {
    friendItem.className = `status ${data.status || 'offline'}`;
    friendItem.parentElement.querySelector('.friend-username').textContent = data.username;
  }
});

  // Blocking and unblocking functionality
  window.blockUser = async (userId) => {
  const token = localStorage.getItem('authToken');
  try {
    const response = await axios.post(`${BACKEND_URL}/api/users/${userId}/block`, {}, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (response.data.success) {
      alert('User blocked successfully');
      await fetchBlockedUsers(); // Refresh blocked users list
      await fetchFriends(); // Refresh friends list to remove the blocked user
      const blockedList = document.getElementById('dm-blocked-users-list');
      if (blockedList) {
        blockedList.innerHTML = ''; // Clear the list before repopulating
        const response = await axios.get(`${BACKEND_URL}/api/users/me/blocked`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (response.data.success) {
          response.data.blockedUsers.forEach(user => {
            const item = document.createElement('div');
            item.className = 'blocked-user-item';
            item.innerHTML = `
              <span>${user.username}</span>
              <button class="action-btn" onclick="unblockUser('${user.id}')">Unblock</button>
            `;
            blockedList.appendChild(item);
          });
        }
      }
    }
  } catch (error) {
    console.error('Block user failed', error.response?.data || error.message);
    alert(error.response?.data?.error || 'Failed to block user');
  }
};

window.unblockUser = async (userId) => {
  const token = localStorage.getItem('authToken');
  try {
    const response = await axios.delete(`${BACKEND_URL}/api/users/${userId}/block`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (response.data.success) {
      alert('User unblocked successfully');
      await fetchBlockedUsers(); // Refresh blocked users list
      await fetchFriends(); // Refresh friends list to show restored friend
    }
  } catch (error) {
    console.error('Unblock user failed', error.response?.data || error.message);
    alert(error.response?.data?.error || 'Failed to unblock user');
  }
};

async function fetchBlockedUsers() {
  const token = localStorage.getItem('authToken');
  try {
    const response = await axios.get(`${BACKEND_URL}/api/users/me/blocked`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (response.data.success) {
      const blockedList = document.getElementById('dm-blocked-users-list');
      if (blockedList) {
        blockedList.innerHTML = ''; // Clear current list
        if (response.data.blockedUsers.length === 0) {
          blockedList.innerHTML = '<p>No blocked users.</p>';
        } else {
          response.data.blockedUsers.forEach(user => {
            const item = document.createElement('div');
            item.className = 'blocked-user-item';
            item.innerHTML = `
              <span>${user.username}</span>
              <button class="action-btn" onclick="unblockUser('${user.id}')">Unblock</button>
            `;
            blockedList.appendChild(item);
          });
        }
      }
    }
  } catch (error) {
    console.error('Fetch blocked users failed', error.response?.data || error.message);
  }
}
  // document.getElementById('friends-list').addEventListener('click', (e) => {
  //   const blockBtn = e.target.closest('.action-btn.danger');
  //   const removeBtn = e.target.closest('.action-btn:not(.danger)');
  //   if (blockBtn) {
  //     const userId = blockBtn.getAttribute('data-user-id');
  //     if (userId) blockUser(userId);
  //   } else if (removeBtn) {
  //     const userId = removeBtn.getAttribute('data-user-id');
  //     if (userId) removeFriend(userId);
  //   }
  // });

  // Initial fetch on load
  await fetchBlockedUsers();

  // Add event listeners for block buttons
  document.querySelectorAll('.block-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const userId = btn.getAttribute('data-user-id');
      if (userId) {
        blockUser(userId);
      }
    });
  });



  const messageInput = document.getElementById('message-input');
  if (messageInput) {
    messageInput.addEventListener('input', () => {
      if (selectedChannelId) {
        socket.emit('typing-start', { channelId: selectedChannelId });
      }
      updateSendButtonState();
    });

    messageInput.addEventListener('blur', () => {
      if (selectedChannelId) {
        socket.emit('typing-stop', { channelId: selectedChannelId });
      }
    });
  }

  const sendButton = document.getElementById('send-button');
if (sendButton) {
  sendButton.addEventListener('click', () => {
    console.log('Send button clicked'); // Debug log
    sendMessage();
  });
}
  if (messageInput) {
    messageInput.addEventListener('keypress', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendMessage();
      }
    });
  }

  await fetchFriends();
  await fetchFriendRequests();
  
  const addFriendBtn = document.getElementById('add-friend-btn');
  if (addFriendBtn) {
    addFriendBtn.addEventListener('click', () => {
      document.getElementById('add-friend-modal').style.display = 'flex';
      document.getElementById('friend-error').style.display = 'none'; // Clear error on open
      document.getElementById('friend-id-input').value = ''; // Clear input on open
    });
  }

  // Add event listener for the Send Friend Request button
  const sendFriendRequestBtn = document.getElementById('send-friend-request-btn');
  if (sendFriendRequestBtn) {
    sendFriendRequestBtn.addEventListener('click', (e) => {
      e.preventDefault(); // Prevent any default form submission behavior
      sendFriendRequest();
    });
  }

  // Initial call to update send button state
  updateSendButtonState();

  window.removeFriend = async (userId) => {
  const token = localStorage.getItem('authToken');
  try {
    // Assuming a DELETE /api/users/me/friends/:userId endpoint
    const response = await axios.delete(`${BACKEND_URL}/api/users/me/friends/${userId}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (response.data.success) {
      alert('Friend removed successfully');
      await fetchFriends(); // Refresh friends list
    }
  } catch (error) {
    console.error('Remove friend failed', error.response?.data || error.message);
    alert(error.response?.data?.error || 'Failed to remove friend');
  }
};
});

// Define updateSendButtonState function (moved to global scope)
function updateSendButtonState() {
  const sendButton = document.getElementById('send-button');
  const content = document.getElementById('message-input')?.value.trim() || '';
  if (sendButton) {
    sendButton.disabled = !content || (selectedServerId ? !selectedChannelId : !selectedRecipientId);
  }
}

updateSendButtonState(); // Initial call

async function fetchServers() {
  const token = localStorage.getItem('authToken');
  try {
    const response = await axios.get(`${BACKEND_URL}/api/servers`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (response.data.success) {
      servers = response.data.servers;
      const serversDiv = document.getElementById('server-sidebar'); // Declare here
      if (serversDiv) {
        displayServers(servers);
      } else {
        console.error('Server sidebar element not found');
      }
    }
  } catch (error) {
    console.error('Fetch servers failed', error);
    if (error.response?.status === 401) {
      localStorage.clear();
      window.location.href = 'login.html';
    } else {
      alert(error.response?.data?.error || 'Failed to fetch servers');
    }
  }
}

function displayServers(servers) {
  console.log('Displaying servers:', servers); // Debug log
  const serversDiv = document.getElementById('server-sidebar');
  if (serversDiv) {
    serversDiv.innerHTML = '';
    // Add DM icon
    const dmIcon = document.createElement('div');
    dmIcon.id = 'dm-icon';
    dmIcon.innerHTML = '<i class="fas fa-user-friends"></i>';
    dmIcon.onclick = selectDMs;
    dmIcon.addEventListener('contextmenu', (e) => {
      e.preventDefault(); // Prevent default context menu for now
    });
    serversDiv.appendChild(dmIcon);

    servers.forEach(server => {
      const icon = document.createElement('div');
      icon.classList.add('server-icon');
      icon.innerText = server.name[0].toUpperCase();
      icon.title = server.name;
      icon.onclick = () => selectServer(server);
      icon.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        showServerContextMenu(e, server._id);
      });
      serversDiv.appendChild(icon);
    });

    const addButton = document.createElement('div');
    addButton.id = 'add-server';
    addButton.innerText = '+';
    addButton.onclick = showAddServerOptions;
    serversDiv.appendChild(addButton);
  } else {
    console.error('Server sidebar element not found');
  }
}



function showAddServerOptions() {
  const isCreate = window.confirm('Click OK to create a server, Cancel to join via invite');
  if (isCreate) {
    document.getElementById('create-server-modal').style.display = 'flex';
  } else {
    document.getElementById('join-invite-modal').style.display = 'flex';
  }
}

async function selectServer(server) {
  selectedServerId = server._id;
  selectedChannelId = null; // Reset channel when switching servers
  document.getElementById('channel-header').textContent = server.name;
  document.querySelectorAll('.server-icon').forEach(icon => icon.classList.remove('active'));
  document.getElementById('dm-icon').classList.remove('active'); // Deselect DM icon
  event.target.classList.add('active');

  // Toggle visibility: Show channel area, hide DM area
  document.getElementById('channel-area').style.display = 'block';
  document.getElementById('dm-channel-area').style.display = 'none';

  await fetchChannels();
  const messagesDiv = document.getElementById('messages');
  if (messagesDiv) {
    messagesDiv.innerHTML = '<div>Select a channel to start chatting...</div>'; // Clear previous messages
  }
  if (servers.find(s => s._id === selectedServerId)?.channels.length > 0) {
    loadChat(servers.find(s => s._id === selectedServerId).channels[0]);
  } else {
    document.getElementById('channels-list').innerHTML = '<p>No channels available.</p>';
  }
}

async function fetchChannels() {
  const token = localStorage.getItem('authToken');
  try {
    const response = await axios.get(`${BACKEND_URL}/api/servers/${selectedServerId}/channels`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (response.data.success) {
      const server = servers.find(s => s._id === selectedServerId);
      server.channels = response.data.channels;
      displayChannels(response.data.channels);
    }
  } catch (error) {
    console.error('Fetch channels failed', error);
    alert(error.response?.data?.error || 'Failed to fetch channels');
  }
}

async function displayChannels(channels) {
  const channelsList = document.getElementById('channels-list');
  channelsList.innerHTML = '';

  const categories = {
    textChannels: { name: 'Text Channels', channels: [] },
    voiceChannels: { name: 'Audio Channels', channels: [] },
    categorized: {}
  };

  let generalChannel = channels.find(c => c.name === 'general' && c.type === 'text');
  let generalVoiceChannel = channels.find(c => c.name === 'General Voice' && c.type === 'voice');

  if (generalChannel) categories.textChannels.channels.push(generalChannel);
  if (generalVoiceChannel) categories.voiceChannels.channels.push(generalVoiceChannel);

  channels.forEach(channel => {
    if (channel.type === 'category') {
      categories.categorized[channel._id] = { name: channel.name, channels: [] };
    } else if (channel.category) {
      categories.categorized[channel.category]?.channels.push(channel);
    } else {
      if (channel.type === 'text' && channel.name !== 'general') {
        categories.textChannels.channels.push(channel);
      } else if (channel.type === 'voice' && channel.name !== 'General Voice') {
        categories.voiceChannels.channels.push(channel);
      }
    }
  });

  Object.values(categories).forEach(category => {
    if (Array.isArray(category.channels)) {
      category.channels.sort((a, b) => a._id.localeCompare(b._id));
    }
  });

  const categoryOrder = ['textChannels', 'voiceChannels', ...Object.keys(categories.categorized)];
  for (const categoryId of categoryOrder) {
    const category = categories[categoryId];
    if (category && (category.channels.length > 0 || categoryId in categories.categorized)) {
      const categoryDiv = document.createElement('div');
      categoryDiv.classList.add('channel-category');
      categoryDiv.innerHTML = `<h3>${category.name}</h3>`;
      const channelItems = document.createElement('div');

      for (const channel of category.channels) {
        const item = document.createElement('div');
        item.classList.add('channel-item');
        const icon = channel.type === 'text' ? '#' : (channel.type === 'voice' ? '🔊' : '');
        item.innerHTML = `<span class="channel-icon">${icon}</span> ${channel.name} <span class="channel-topic">(${channel.topic || 'No topic'})</span>`;

        if (channel.type === 'text') {
          item.onclick = () => loadChat(channel);
        } else if (channel.type === 'voice') {
          item.onclick = (e) => joinVoiceChannel(e, channel._id);
          const activeUsers = await fetchActiveUsersForChannel(channel._id);
          if (activeUsers.length > 0) {
            const usersList = document.createElement('div');
            usersList.style.marginLeft = '20px';
            usersList.style.fontSize = '12px';
            usersList.style.color = '#b9bbbe';
            activeUsers.forEach(user => {
              const userSpan = document.createElement('div');
              userSpan.textContent = user.username + (user.isMuted ? ' (Muted)' : '');
              userSpan.style.marginLeft = '5px';
              userSpan.dataset.userId = user.userId; // Store user ID for speaking detection
              usersList.appendChild(userSpan);
            });
            item.appendChild(usersList);
          }
        }

        item.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          console.log('Right-clicked channel:', channel.name);
          showChannelContextMenu(e, channel);
        });
        channelItems.appendChild(item);
      }

      // Add plus icon for creating new channel
      const createBtn = document.createElement('button');
      createBtn.textContent = '+';
      createBtn.className = 'channel-create-btn';
      createBtn.style.marginLeft = '5px';
      createBtn.style.display = 'inline-block';
      createBtn.style.verticalAlign = 'middle';
      createBtn.onclick = (e) => {
        e.stopPropagation();
        console.log('Create channel button clicked');
        showCreateChannelModal();
      };
      channelItems.appendChild(createBtn);

      categoryDiv.appendChild(channelItems);
      channelsList.appendChild(categoryDiv);
    }
  }
}

async function loadChat(channel) {
  if (channel.type !== 'text') return; // Only load chat for text channels
  selectedChannelId = channel._id;
  document.getElementById('channel-topic').textContent = channel.topic || '';
  document.querySelectorAll('.channel-item').forEach(item => item.classList.remove('active'));
  document.querySelectorAll(`.channel-item`).forEach(item => {
    if (item.textContent.includes(channel.name)) item.classList.add('active');
  });

  const messagesDiv = document.getElementById('messages');
  messagesDiv.innerHTML = '<div>Loading messages...</div>';

  try {
    const response = await axios.get(`${BACKEND_URL}/api/servers/${selectedServerId}/channels/${channel._id}/messages?limit=50`, {
      headers: { Authorization: `Bearer ${localStorage.getItem('authToken')}` }
    });
    messagesDiv.innerHTML = '';
    response.data.messages.forEach(displayMessage);
    socket.emit('join-channel', channel._id);
  } catch (error) {
    console.error('Fetch messages failed', error);
    messagesDiv.innerHTML = '<div>Failed to load messages.</div>';
  }
}

function displayMessage(message) {
  const messagesDiv = document.getElementById('messages');
  const messageDiv = document.createElement('div');
  messageDiv.id = `message-${message._id}`;
  messageDiv.className = 'message';
  messageDiv.innerHTML = `
    <span class="author" data-user-id="${message.author._id}">${message.author.username}</span>
    <span class="timestamp">${new Date(message.createdAt).toLocaleTimeString()}</span>
    <div class="content">${message.content}</div>
    ${message.attachments?.length > 0 ? `<div class="attachments">${message.attachments.map(a => `<a href="${a.url}" target="_blank">${a.filename}</a>`).join(', ')}</div>` : ''}
  `;
  // Right-click context menu for message
  messageDiv.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    console.log('Right-clicked message:', message._id); // Debug log
    showMessageContextMenu(e, message);
  });
  messagesDiv.appendChild(messageDiv);
  messagesDiv.scrollTop = messagesDiv.scrollHeight;
}

async function createServer() {
  const token = localStorage.getItem('authToken');
  const nameInput = document.getElementById('server-name');
  const descriptionInput = document.getElementById('server-desc');
  const name = nameInput.value.trim();
  const description = descriptionInput.value.trim();

  if (!name) {
    document.getElementById('create-error').textContent = 'Server name is required';
    return;
  }

  try {
    const response = await axios.post(`${BACKEND_URL}/api/servers`, { name, description }, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (response.data.success) {
      closeModal('create-server-modal');
      fetchServers();
    }
  } catch (error) {
    document.getElementById('create-error').textContent = error.response?.data?.error || 'Create failed';
  }
}

async function joinServer() {
  const token = localStorage.getItem('authToken');
  const inviteCode = document.getElementById('invite-code').value;

  if (!inviteCode) {
    document.getElementById('join-error').textContent = 'Invite code is required';
    return;
  }

  try {
    const response = await axios.post(`${BACKEND_URL}/api/servers/join/${inviteCode}`, {}, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (response.data.success) {
      closeModal('join-invite-modal');
      fetchServers();
    }
  } catch (error) {
    document.getElementById('join-error').textContent = error.response?.data?.error || 'Join failed';
  }
}

async function showServerContextMenu(event, serverId) {
  event.preventDefault();

  const menu = document.createElement('div');
  menu.style.position = 'absolute';
  menu.style.backgroundColor = '#2f3136';
  menu.style.border = '1px solid #202225';
  menu.style.borderRadius = '4px';
  menu.style.padding = '5px 0';
  menu.style.zIndex = '1000';
  menu.style.left = `${event.pageX}px`;
  menu.style.top = `${event.pageY}px`;

  const token = localStorage.getItem('authToken');
  const response = await axios.get(`${BACKEND_URL}/api/servers/${serverId}/invite`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (response.data.success) {
    const inviteItem = document.createElement('div');
    inviteItem.textContent = `Invite Code: ${response.data.inviteCode}`;
    inviteItem.style.padding = '5px 15px';
    inviteItem.style.cursor = 'default';
    menu.appendChild(inviteItem);

    const regenerateItem = document.createElement('div');
    regenerateItem.textContent = 'Regenerate Invite';
    regenerateItem.style.padding = '5px 15px';
    regenerateItem.style.cursor = 'pointer';
    regenerateItem.addEventListener('click', async () => {
      const regenResponse = await axios.post(`${BACKEND_URL}/api/servers/${serverId}/invite/regenerate`, {}, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (regenResponse.data.success) {
        const newInviteCode = regenResponse.data.newInviteCode;
        inviteItem.textContent = `Invite Code: ${newInviteCode}`;
        window.focus();
        setTimeout(() => {
          navigator.clipboard.writeText(newInviteCode).then(() => {
            alert(`New invite code generated and copied to clipboard: ${newInviteCode}`);
          }, (err) => {
            console.error('Clipboard error:', err);
            alert(`New invite code generated: ${newInviteCode} (Copy failed: ${err.message})`);
          });
        }, 100);
      }
    });
    menu.appendChild(regenerateItem);
  }

  document.body.appendChild(menu);

  const closeMenu = (e) => {
    if (!menu.contains(e.target)) {
      menu.remove();
      document.removeEventListener('click', closeMenu);
    }
  };
  document.addEventListener('click', closeMenu);
}

function closeModal(modalId) {
  document.getElementById(modalId).style.display = 'none';
}

function showEditChannelModal(channel) {
  document.getElementById('edit-channel-name').value = channel.name || '';
  document.getElementById('edit-channel-description').value = channel.description || '';
  document.getElementById('edit-channel-topic').value = channel.topic || '';
  document.getElementById('edit-channel-type').value = channel.type || 'text';
  document.getElementById('edit-channel-modal').style.display = 'flex';
}

async function updateChannel(channelId) {
  const token = localStorage.getItem('authToken');
  const name = document.getElementById('edit-channel-name').value.trim();
  const description = document.getElementById('edit-channel-description').value.trim();
  const topic = document.getElementById('edit-channel-topic').value.trim();
  const type = document.getElementById('edit-channel-type').value;

  if (!name) {
    document.getElementById('edit-error').textContent = 'Channel name is required';
    return;
  }

  try {
    const response = await axios.put(`${BACKEND_URL}/api/servers/${selectedServerId}/channels/${channelId}`, { name, topic }, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (response.data.success) {
      closeModal('edit-channel-modal');
      fetchChannels();
    }
  } catch (error) {
    document.getElementById('edit-error').textContent = error.response?.data?.error || 'Update failed';
  }
}

function showDeleteChannelModal(channel) {
  selectedChannelId = channel._id;
  document.getElementById('delete-channel-modal').style.display = 'flex';
}

async function confirmDeleteChannel() {
  const token = localStorage.getItem('authToken');
  try {
    const response = await axios.delete(`${BACKEND_URL}/api/servers/${selectedServerId}/channels/${selectedChannelId}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (response.data.success) {
      closeModal('delete-channel-modal');
      fetchChannels();
    }
  } catch (error) {
    document.getElementById('delete-error').textContent = error.response?.data?.error || 'Delete failed';
  }
}

function showCreateChannelModal() {
  document.getElementById('create-channel-name').value = '';
  document.getElementById('create-channel-type').value = 'text';
  document.getElementById('create-channel-topic').value = '';
  document.getElementById('create-channel-modal').style.display = 'flex';
}

async function createChannel() {
  const token = localStorage.getItem('authToken');
  const name = document.getElementById('create-channel-name').value.trim();
  const type = document.getElementById('create-channel-type').value;
  const topic = document.getElementById('create-channel-topic').value.trim();

  if (!name) {
    document.getElementById('create-channel-error').textContent = 'Channel name is required';
    return;
  }

  try {
    const response = await axios.post(`${BACKEND_URL}/api/servers/${selectedServerId}/channels`, { name, type, topic }, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (response.data.success) {
      closeModal('create-channel-modal');
      fetchChannels();
    }
  } catch (error) {
    document.getElementById('create-channel-error').textContent = error.response?.data?.error || 'Create failed';
  }
}

function sendMessage() {
  const content = document.getElementById('message-input')?.value.trim() || '';
  console.log('Sending message - content:', content, 'selectedServerId:', selectedServerId, 'selectedRecipientId:', selectedRecipientId);
  if (!content) return;

  const token = localStorage.getItem('authToken');
  if (selectedServerId) {
    // Server channel mode
    if (!selectedChannelId) return;
    const formData = new FormData();
    formData.append('content', content);
    const files = document.getElementById('file-input')?.files || [];
    for (let i = 0; i < files.length; i++) {
      formData.append('files', files[i]);
    }

    axios.post(`${BACKEND_URL}/api/servers/${selectedServerId}/channels/${selectedChannelId}/messages`, formData, {
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'multipart/form-data'
      }
    }).then(response => {
      if (response.data.success) {
        document.getElementById('message-input').value = '';
        document.getElementById('file-input').value = '';
        console.log('Message sent successfully:', response.data);
      }
    }).catch(error => {
      console.error('Send message failed', error.response?.data || error);
      alert(error.response?.data?.error || 'Failed to send message');
    });
  } else if (selectedRecipientId) {
    // DM mode
    sendDMMessage();
  } else {
    alert('Select a friend to start chatting.');
  }
  updateSendButtonState();
}

function showTypingIndicator(username) {
  const messagesDiv = document.getElementById('messages');
  let indicator = messagesDiv.querySelector('.typing-indicator');
  if (!indicator) {
    indicator = document.createElement('div');
    indicator.className = 'typing-indicator';
    messagesDiv.appendChild(indicator);
  }
  indicator.textContent = `${username} is typing...`;
}

function hideTypingIndicator() {
  const indicator = document.getElementById('messages').querySelector('.typing-indicator');
  if (indicator) indicator.remove();
}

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

function showChannelContextMenu(event, channel) {
  event.preventDefault();

  const menu = document.createElement('div');
  menu.style.position = 'absolute';
  menu.style.backgroundColor = '#2f3136';
  menu.style.border = '1px solid #202225';
  menu.style.borderRadius = '4px';
  menu.style.padding = '5px 0';
  menu.style.zIndex = '1000';
  menu.style.left = `${event.pageX}px`;
  menu.style.top = `${event.pageY}px`;

  const editItem = document.createElement('div');
  editItem.textContent = 'Edit Channel';
  editItem.style.padding = '5px 15px';
  editItem.style.cursor = 'pointer';
  editItem.addEventListener('click', () => {
    console.log('Edit clicked for channel:', channel.name); // Debug log
    showEditChannelModal(channel);
    menu.remove();
  });
  menu.appendChild(editItem);

  const deleteItem = document.createElement('div');
  deleteItem.textContent = 'Delete Channel';
  deleteItem.style.padding = '5px 15px';
  deleteItem.style.cursor = 'pointer';
  deleteItem.addEventListener('click', () => {
    console.log('Delete clicked for channel:', channel.name); // Debug log
    showDeleteChannelModal(channel);
    menu.remove();
  });
  menu.appendChild(deleteItem);

  document.body.appendChild(menu);

  const closeMenu = (e) => {
    if (!menu.contains(e.target)) {
      menu.remove();
      document.removeEventListener('click', closeMenu);
    }
  };
  document.addEventListener('click', closeMenu);
}

function showMessageContextMenu(event, message) {
  event.preventDefault();

  console.log('Message author:', message.author); // Debug log
  const menu = document.createElement('div');
  menu.style.position = 'absolute';
  menu.style.backgroundColor = '#2f3136';
  menu.style.border = '1px solid #202225';
  menu.style.borderRadius = '4px';
  menu.style.padding = '5px 0';
  menu.style.zIndex = '1000';
  menu.style.left = `${event.pageX}px`;
  menu.style.top = `${event.pageY}px`;
  menu.style.color = '#fff'; // Ensure text is visible

  const user = JSON.parse(localStorage.getItem('user'));
  const userId = user ? user._id : null;
  console.log('User ID:', userId); // Debug log

  if (message.author && message.author._id && userId && message.author._id.toString() === userId) {
    // Edit option
    const editItem = document.createElement('div');
    editItem.textContent = 'Edit Message';
    editItem.style.padding = '5px 15px';
    editItem.style.cursor = 'pointer';
    editItem.addEventListener('click', () => {
      showEditMessageModal(message);
      menu.remove();
    });
    menu.appendChild(editItem);

    // Delete option
    const deleteItem = document.createElement('div');
    deleteItem.textContent = 'Delete Message';
    deleteItem.style.padding = '5px 15px';
    deleteItem.style.cursor = 'pointer';
    deleteItem.addEventListener('click', () => {
      if (confirm('Are you sure you want to delete this message?')) {
        deleteMessage(message._id);
      }
      menu.remove();
    });
    menu.appendChild(deleteItem);
  } else {
    console.log('No edit/delete options: Author mismatch or invalid user');
  }

  document.body.appendChild(menu);

  const closeMenu = (e) => {
    if (!menu.contains(e.target)) {
      menu.remove();
      document.removeEventListener('click', closeMenu);
    }
  };
  document.addEventListener('click', closeMenu);
}

async function editMessage(messageId, newContent) {
  const token = localStorage.getItem('authToken');
  try {
    const response = await axios.put(
      `${BACKEND_URL}/api/servers/${selectedServerId}/channels/${selectedChannelId}/messages/${messageId}`,
      { content: newContent },
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!response.data.success) {
      alert(response.data.error || 'Failed to edit message');
    }
  } catch (error) {
    console.error('Edit message failed:', error);
    alert(error.response?.data?.error || 'Failed to edit message');
  }
}

async function deleteMessage(messageId) {
  const token = localStorage.getItem('authToken');
  try {
    const response = await axios.delete(
      `${BACKEND_URL}/api/servers/${selectedServerId}/channels/${selectedChannelId}/messages/${messageId}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!response.data.success) {
      alert(response.data.error || 'Failed to delete message');
    }
  } catch (error) {
    console.error('Delete message failed:', error);
    alert(error.response?.data?.error || 'Failed to delete message');
  }
}

async function fetchUserProfile(token) {
  try {
    const response = await axios.get(`${BACKEND_URL}/api/users/me`, {
      headers: { Authorization: `Bearer ${token}` },
      timeout: 5000 // Add timeout to avoid hanging
    });
    if (response.data.success) {
      localStorage.setItem('user', JSON.stringify(response.data.user));
      updateUserDisplay(response.data.user);
      console.log('User profile fetched successfully:', response.data.user);
    }
  } catch (error) {
    console.error('Fetch user profile failed:', error.message, error.response?.data?.error || 'No response data');
    if (error.code === 'ECONNABORTED') {
      alert('Request timed out. Ensure the backend server is running at http://localhost:3001');
    } else if (error.response?.status === 401) {
      localStorage.clear();
      window.location.href = 'login.html';
    } else {
      alert(error.response?.data?.error || 'Failed to fetch user profile. Check console for details.');
    }
  }
}



function updateUserDisplay(user) {
  const userDisplay = document.getElementById('user-display');
  if (userDisplay) {
    const avatarImg = userDisplay.querySelector('#user-avatar');
    const usernameSpan = userDisplay.querySelector('#username');
    const statusSpan = userDisplay.querySelector('#user-status');

    if (avatarImg && usernameSpan && statusSpan) {
      avatarImg.src = user.avatar || 'https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcTy1xykawc-SvbMIj-suZjw2OUmj8mGFvFPrA&s';
      avatarImg.onerror = () => (avatarImg.src = 'https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcTy1xykawc-SvbMIj-suZjw2OUmj8mGFvFPrA&s'); // Fallback to placeholder if default fails
      usernameSpan.textContent = user.username;
      usernameSpan.onclick = () => {
        console.log('Username clicked, opening profile for:', user.username); // Debug log
        showProfileScreen(user);
      };
      statusSpan.className = `status ${user.status || 'offline'}`;
    } else {
      console.error('Required user display elements not found');
    }
  } else {
    console.error('user-display element not found');
  }
}

function showProfileScreen(user) {
  const profileScreen = document.getElementById('profile-screen');
  const usernameSpan = document.getElementById('profile-username');
  const emailSpan = document.getElementById('profile-email');
  const statusSpan = document.getElementById('profile-status');
  const serversSpan = document.getElementById('profile-servers');
  const joinedSpan = document.getElementById('profile-joined');
  const usernameInput = document.getElementById('profile-username-input');
  const statusSelect = document.getElementById('profile-status-select');
  const errorMsg = document.getElementById('profile-error');

  if (profileScreen && usernameSpan && emailSpan && statusSpan && serversSpan && joinedSpan && usernameInput && statusSelect) {
    usernameSpan.textContent = user.username;
    emailSpan.textContent = user.email;
    statusSpan.textContent = user.status || 'offline';
    serversSpan.textContent = user.servers.length;
    joinedSpan.textContent = new Date(user.createdAt).toLocaleDateString();
    usernameInput.value = user.username;
    statusSelect.value = user.status || 'offline';

    // Add user ID to the profile details
    const userIdSpan = document.createElement('p');
    userIdSpan.innerHTML = `<strong>User ID:</strong> <span id="profile-user-id">${user._id}</span>`;
    const profileDetails = document.getElementById('profile-details');
    if (profileDetails && !profileDetails.querySelector('#profile-user-id')) {
      profileDetails.appendChild(userIdSpan);
    } else if (profileDetails) {
      profileDetails.querySelector('#profile-user-id').textContent = user._id;
    }

    profileScreen.style.display = 'flex';
    errorMsg.style.display = 'none'; // Hide error message initially
  } else {
    console.error('Profile screen elements not found');
  }

  const form = document.getElementById('profile-form');
  if (form) {
    form.onsubmit = async (e) => {
      e.preventDefault();
      const formData = new FormData(form);
      const token = localStorage.getItem('authToken');
      try {
        const response = await axios.put(`${BACKEND_URL}/api/users/me`, formData, {
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'multipart/form-data'
          }
        });
        if (response.data.success) {
          alert('Profile updated successfully');
          closeProfileScreen();
          await fetchUserProfile(token); // Refresh user data
        }
      } catch (error) {
        console.error('Update profile failed:', error.message, error.response?.data?.error || 'No response data');
        errorMsg.textContent = error.response?.data?.error || 'Failed to update profile';
        errorMsg.style.display = 'block';
      }
    };
  }
}

function closeProfileScreen() {
  const profileScreen = document.getElementById('profile-screen');
  if (profileScreen) {
    profileScreen.style.display = 'none';
  }
}

// ... (rest of the code remains unchanged, ensure fetchUserProfile calls updateUserDisplay) ...


function showEditMessageModal(message) {
  const modal = document.createElement('div');
  modal.className = 'modal';
  modal.style.display = 'flex';

  const modalContent = document.createElement('div');
  modalContent.className = 'modal-content';

  const closeBtn = document.createElement('span');
  closeBtn.className = 'close';
  closeBtn.textContent = '&times;';
  closeBtn.onclick = () => document.body.removeChild(modal);
  modalContent.appendChild(closeBtn);

  const input = document.createElement('textarea');
  input.className = 'input';
  input.value = message.content;
  input.style.height = '100px';
  input.style.resize = 'vertical';
  modalContent.appendChild(input);

  const saveButton = document.createElement('button');
  saveButton.className = 'button';
  saveButton.textContent = 'Save';
  saveButton.addEventListener('click', () => {
    const newContent = input.value.trim();
    if (newContent && newContent !== message.content) {
      editMessage(message._id, newContent);
    }
    document.body.removeChild(modal);
  });
  modalContent.appendChild(saveButton);

  const cancelButton = document.createElement('button');
  cancelButton.className = 'button';
  cancelButton.textContent = 'Cancel';
  cancelButton.style.marginLeft = '10px';
  cancelButton.addEventListener('click', () => document.body.removeChild(modal));
  modalContent.appendChild(cancelButton);

  modal.appendChild(modalContent);
  document.body.appendChild(modal);
}

async function fetchFriends() {
  const token = localStorage.getItem('authToken');
  try {
    const response = await axios.get(`${BACKEND_URL}/api/users/me/friends`, { headers: { Authorization: `Bearer ${token}` } });
    if (response.data.success) {
      displayFriends(response.data.friends);
    }
  } catch (error) {
    console.error('Fetch friends failed', error);
  }
  if (typeof fetchFriendRequests === 'function') await fetchFriendRequests();
  if (typeof fetchBlockedUsers === 'function') await fetchBlockedUsers(); // Safe call
}

function displayFriends(friends) {
  const friendsList = document.getElementById('dm-friends-list');
  if (friendsList) {
    friendsList.innerHTML = '';
    friends.forEach(friend => {
      const item = document.createElement('div');
      item.className = 'friend-item';
      item.setAttribute('data-user-id', friend.id);
      item.innerHTML = `
        <img class="avatar" src="${friend.avatar || 'https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcTy1xykawc-SvbMIj-suZjw2OUmj8mGFvFPrA&s'}" onerror="this.src='https://cdn.pfps.gg/pfps/4909-default-discord.png';">
        <span class="friend-username" data-user-id="${friend.id}">${friend.username}</span>
        <span class="status ${friend.status || 'offline'}"></span>
      `;
      item.onclick = () => {
        selectedRecipientId = friend.id;
        selectedRecipientUsername = friend.username;
        startDMWithFriend(friend.id, friend.username);
      };
      item.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        console.log('Right-click on friend item:', friend.username);
        showFriendContextMenu(e, friend);
      });
      friendsList.appendChild(item);
    });
  }
}

async function startDMWithFriend(userId, username) {
  document.getElementById('channel-topic').textContent = `DM with ${username}`;
  document.querySelectorAll('.friend-item').forEach(item => item.classList.remove('active'));
  const selectedItem = document.querySelector(`.friend-item[data-user-id="${userId}"]`);
  if (selectedItem) {
    selectedItem.classList.add('active');
  }

  const messagesDiv = document.getElementById('messages');
  messagesDiv.innerHTML = '<div>Loading messages...</div>';
  document.getElementById('input-area').style.display = 'flex'; // Show input area

  try {
    const token = localStorage.getItem('authToken');
    const response = await axios.get(`${BACKEND_URL}/api/direct-messages?recipient=${userId}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (response.data.success) {
      messagesDiv.innerHTML = '';
      response.data.messages.forEach(message => displayDMMessage(message, { _id: userId, username }));
      socket.emit('join-dm', { recipientId: userId });
    }
  } catch (error) {
    console.error('Fetch DM messages failed', error);
    messagesDiv.innerHTML = '<div>Failed to load DM messages.</div>';
  }
}

function showFriendContextMenu(event, friend) {
  event.preventDefault();
  const menu = document.createElement('div');
  menu.className = 'context-menu';
  menu.style.position = 'absolute';
  menu.style.left = `${event.pageX}px`;
  menu.style.top = `${event.pageY}px`;
  menu.style.backgroundColor = '#2f3136';
  menu.style.border = '1px solid #202225';
  menu.style.borderRadius = '4px';
  menu.style.padding = '5px 0';
  menu.style.zIndex = '1000';
  menu.style.color = '#dcddde';
  menu.style.display = 'block'; // Ensure menu is visible

  console.log('Creating context menu for:', friend.username); // Debug log

  const removeItem = document.createElement('div');
  removeItem.className = 'context-menu-item';
  removeItem.textContent = 'Remove Friend';
  removeItem.addEventListener('click', () => {
    removeFriend(friend.id);
    menu.remove();
  });
  menu.appendChild(removeItem);

  const blockItem = document.createElement('div');
  blockItem.className = 'context-menu-item';
  blockItem.textContent = 'Block Friend';
  blockItem.addEventListener('click', () => {
    blockUser(friend.id);
    menu.remove();
  });
  menu.appendChild(blockItem);

  document.body.appendChild(menu);

  const closeMenu = (e) => {
    if (!menu.contains(e.target)) {
      menu.remove();
      document.removeEventListener('click', closeMenu);
    }
  };
  document.addEventListener('click', closeMenu);
}

function updateFriendStatus(friendId, status, isOnline) {
  const friendItem = document.querySelector(`.friend-item`);
  if (friendItem) {
    const statusSpan = friendItem.querySelector('.status');
    if (statusSpan) statusSpan.className = `status ${status || 'offline'}`;
  }
}

async function fetchFriendRequests() {
  const token = localStorage.getItem('authToken');
  try {
    const response = await axios.get(`${BACKEND_URL}/api/users/me/friend-requests`, { headers: { Authorization: `Bearer ${token}` } });
    if (response.data.success) {
      console.log('Friend requests data:', response.data.requests); // Debug log
      displayFriendRequests(response.data.requests);
    }
  } catch (error) {
    console.error('Fetch friend requests failed', error);
  }
}

function displayFriendRequests(requests) {
  const requestsList = document.getElementById('dm-friend-requests');
  if (!requestsList) {
    console.error('dm-friend-requests element not found');
    return;
  }
  requestsList.innerHTML = '';
  if (!requests || requests.length === 0) {
    requestsList.innerHTML = '<p>No friend requests.</p>';
    return;
  }
  requests.forEach(request => {
    console.log('Processing request:', request); // Debug log
    const item = document.createElement('div');
    item.className = 'request-item';
    item.innerHTML = `
      <img class="avatar" src="${request.fromUser.avatar || 'https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcTy1xykawc-SvbMIj-suZjw2OUmj8mGFvFPrA&s'}" onerror="this.src='https://cdn.pfps.gg/pfps/4909-default-discord.png';">
      <span>${request.fromUser.username}</span>
      <span class="status ${request.fromUser.status || 'offline'}"></span>
      ${request.type === 'incoming' ? `
        <button class="action-btn" onclick="acceptFriendRequest('${request.id}')">Accept</button>
        <button class="action-btn" style="background-color: #f04747;" onclick="declineFriendRequest('${request.id}')">Decline</button>
      ` : '<span>(Pending)</span>'}
    `;
    requestsList.appendChild(item);
  });
}

async function sendFriendRequest() {
  const token = localStorage.getItem('authToken');
  const userId = document.getElementById('friend-id-input').value.trim();
  const errorMsg = document.getElementById('friend-error');
  if (!userId) {
    errorMsg.textContent = 'User ID is required';
    errorMsg.style.display = 'block';
    return;
  }
  try {
    const response = await axios.post(`${BACKEND_URL}/api/users/${userId}/friend-request`, {}, { headers: { Authorization: `Bearer ${token}` } });
    if (response.data.success) {
      alert('Friend request sent successfully');
      closeAddFriendModal();
      await fetchFriends(); // Refresh the friends list
    }
  } catch (error) {
    console.error('Send friend request failed', error);
    errorMsg.textContent = error.response?.data?.error || 'Failed to send friend request';
    errorMsg.style.display = 'block';
  }
}

async function acceptFriendRequest(requestId) {
  const token = localStorage.getItem('authToken');
  try {
    const response = await axios.post(`${BACKEND_URL}/api/users/me/friend-requests/${requestId}/accept`, {}, { headers: { Authorization: `Bearer ${token}` } });
    if (response.data.success) {
      alert('Friend request accepted');
      fetchFriends();
      fetchFriendRequests();
    }
  } catch (error) {
    console.error('Accept friend request failed', error);
  }
}

async function declineFriendRequest(requestId) {
  const token = localStorage.getItem('authToken');
  try {
    const response = await axios.post(`${BACKEND_URL}/api/users/me/friend-requests/${requestId}/decline`, {}, { headers: { Authorization: `Bearer ${token}` } });
    if (response.data.success) {
      alert('Friend request declined');
      fetchFriendRequests();
    }
  } catch (error) {
    console.error('Decline friend request failed', error);
  }
}

async function removeFriend(friendId) {
  const token = localStorage.getItem('authToken');
  try {
    const response = await axios.delete(`${BACKEND_URL}/api/users/me/friends/${friendId}`, { headers: { Authorization: `Bearer ${token}` } });
    if (response.data.success) {
      alert('Friend removed successfully');
      fetchFriends();
    }
  } catch (error) {
    console.error('Remove friend failed', error);
  }
}

function closeAddFriendModal() {
  document.getElementById('add-friend-modal').style.display = 'none';
  document.getElementById('friend-error').style.display = 'none';
}

function highlightSpeakingUser(userId) {
  const channelsList = document.getElementById('channels-list');
  const userSpans = channelsList.querySelectorAll(`[data-user-id="${userId}"]`);
  userSpans.forEach(span => {
    span.style.color = '#43b581'; // Green
    setTimeout(() => { span.style.color = '#b9bbbe'; }, 2000); // Reset after 2s
  });
}

// Join a voice channel
async function joinVoiceChannel(event, channelId) {
  if (currentVoiceSessionId === channelId) return; // Already in this channel
  if (currentVoiceSessionId) leaveVoiceChannel(); // Leave current channel if any

  currentVoiceSessionId = channelId;
  document.getElementById('voice-controls').style.display = 'block';

  try {
    // Get local audio stream
    localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    document.getElementById('voice-status').textContent = 'Connected';

    // Generate a unique peerId for this session
    const peerId = `peer-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    const socketId = socket.id; // Assuming socket.id is available
    const userId = JSON.parse(localStorage.getItem('user'))._id;

    // Join the voice session
    const response = await axios.post(`${BACKEND_URL}/api/voice/sessions`, {
      type: 'channel',
      channelId: channelId,
      peerId: peerId,
      socketId: socketId
    }, {
      headers: { Authorization: `Bearer ${localStorage.getItem('authToken')}` }
    });

    if (response.data.success) {
      const session = response.data.session;
      console.log('Joined voice session:', session.sessionId); // Debug log

      socket.emit('join-voice', { sessionId: session.sessionId, userId, peerId });

      // Setup speaking detection with debounce
      const audioContext = new AudioContext();
      const analyser = audioContext.createAnalyser();
      const microphone = audioContext.createMediaStreamSource(localStream);
      microphone.connect(analyser);
      analyser.fftSize = 256;
      const bufferLength = analyser.frequencyBinCount;
      const dataArray = new Uint8Array(bufferLength);
      let lastEmitTime = 0;
      const debounceTime = 500; // Emit no more than once every 500ms

      const detectSpeaking = () => {
        analyser.getByteFrequencyData(dataArray);
        const average = dataArray.reduce((a, b) => a + b, 0) / bufferLength;
        const now = Date.now();
        if (average > 20 && now - lastEmitTime > debounceTime) {
          socket.emit('user-speaking', { sessionId: session.sessionId, userId });
          console.log('Speaking detected, average level:', average); // Debug log
          lastEmitTime = now;
        }
        requestAnimationFrame(detectSpeaking);
      };
      detectSpeaking();

      // Real-time user join/leave updates
      socket.on('voice-user-joined', async (data) => {
        if (data.sessionId === session.sessionId && data.userId !== userId) {
          await createPeerConnection(data.userId, data.peerId, false);
          console.log('User joined voice:', data.userId); // Debug log
          await fetchChannels(); // Refresh UI in real-time
        }
      });

      socket.on('offer', async (data) => {
        if (data.sessionId === session.sessionId) {
          await handleOffer(data);
          console.log('Received offer from:', data.fromUserId); // Debug log
        }
      });

      socket.on('answer', async (data) => {
        if (data.sessionId === session.sessionId) {
          await handleAnswer(data);
          console.log('Received answer from:', data.fromUserId); // Debug log
        }
      });

      socket.on('ice-candidate', async (data) => {
        if (data.sessionId === session.sessionId) {
          await handleIceCandidate(data);
          console.log('Received ICE candidate from:', data.fromUserId); // Debug log
        }
      });

      socket.on('voice-user-left', async(data) => {
        if (data.sessionId === session.sessionId) {
          removePeerConnection(data.userId);
          console.log('User left voice:', data.userId); // Debug log
          await fetchChannels(); // Refresh UI in real-time
        }
      });

      socket.on('user-speaking', (data) => {
        if (data.sessionId === session.sessionId) {
          highlightSpeakingUser(data.userId);
          console.log('User speaking:', data.userId); // Debug log
        }
      });

      // Initial fetch of existing users
      const sessionsResponse = await axios.get(`${BACKEND_URL}/api/voice/sessions`, {
        headers: { Authorization: `Bearer ${localStorage.getItem('authToken')}` }
      });
      if (sessionsResponse.data.success) {
        const activeSession = sessionsResponse.data.sessions.find(s => s.sessionId === session.sessionId);
        if (activeSession) {
          activeSession.activeUsers.forEach(user => {
            if (user.user !== userId) {
              createPeerConnection(user.user, user.peerId, true);
            }
          });
          await fetchChannels(); // Initial UI refresh
        }
      }
    }
  } catch (error) {
    console.error('Error joining voice channel:', error);
    alert('Failed to join voice channel');
    leaveVoiceChannel(); // Clean up on failure
  }
}

// Function to update active users list in UI
function updateActiveUsers(activeUsers, currentUserId) {
  const activeUsersDiv = document.getElementById('active-users');
  if (activeUsersDiv) {
    activeUsersDiv.innerHTML = ''; // Clear existing list
    const users = activeUsers.filter(user => user.user !== currentUserId).map(user => {
      const username = user.user.username || 'Unknown User'; // Assuming user object has username
      return `<span style="margin-right: 10px;">${username} ${user.isMuted ? '(Muted)' : ''}</span>`;
    });
    if (users.length > 0) {
      activeUsersDiv.innerHTML = `Active Users: ${users.join('')}`;
    } else {
      activeUsersDiv.innerHTML = 'No other users in this channel.';
    }
  }
}

async function fetchActiveUsersForChannel(channelId) {
  try {
    const response = await axios.get(`${BACKEND_URL}/api/voice/sessions`, {
      headers: { Authorization: `Bearer ${localStorage.getItem('authToken')}` }
    });
    console.log('Fetched voice sessions:', response.data.sessions); // Debug log
    if (response.data.success) {
      const activeSession = response.data.sessions.find(s => s.channel === channelId && s.isActive);
      const activeUsers = activeSession ? activeSession.activeUsers.map(user => ({
        username: user.user.username || 'Unknown User',
        isMuted: user.isMuted,
        userId: user.user._id
      })) : [];
      console.log(`Active users for channel ${channelId}:`, activeUsers); // Debug log
      return activeUsers;
    }
    return [];
  } catch (error) {
    console.error('Error fetching active users:', error);
    return [];
  }
}

// Leave a voice channel
function leaveVoiceChannel() {
  if (!currentVoiceSessionId) return;

  socket.emit('leave-voice', { sessionId: currentVoiceSessionId });
  peerConnections.forEach((pc, userId) => {
    if (pc.signalingState !== 'closed') {
      pc.close();
    }
  });
  peerConnections.clear();

  if (localStream) {
    localStream.getTracks().forEach(track => track.stop());
    localStream = null;
  }
  if (screenStream) {
    screenStream.getTracks().forEach(track => track.stop());
    screenStream = null;
  }

  currentVoiceSessionId = null;
  document.getElementById('voice-controls').style.display = 'none';
  document.getElementById('voice-status').textContent = '';

  // Leave the session on the backend
  axios.delete(`${BACKEND_URL}/api/voice/sessions/${currentVoiceSessionId}`, {
    headers: { Authorization: `Bearer ${localStorage.getItem('authToken')}` }
  }).catch(error => console.error('Failed to leave session:', error));
}

// Toggle mute
function toggleMute() {
  if (localStream) {
    localStream.getAudioTracks()[0].enabled = !localStream.getAudioTracks()[0].enabled;
    document.getElementById('voice-status').textContent = localStream.getAudioTracks()[0].enabled ? 'Connected' : 'Muted';
  }
}

// Toggle video (optional, can be expanded)
function toggleVideo() {
  alert('Video functionality is not fully implemented yet.');
}

// Toggle screen sharing
async function toggleScreenShare() {
  if (!screenStream) {
    try {
      const sources = await window.electronAPI.getDesktopSources({ types: ['screen'] });
      const source = sources[0]; // Use the first screen; in production, prompt user
      screenStream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          mandatory: {
            chromeMediaSource: 'desktop',
            chromeMediaSourceId: source.id
          }
        }
      });
      peerConnections.forEach(pc => {
        screenStream.getTracks().forEach(track => pc.addTrack(track, screenStream));
      });
      document.getElementById('voice-status').textContent = 'Screen Sharing';
      console.log('Screen sharing started:', source.id); // Debug log
    } catch (error) {
      console.error('Error starting screen share:', error);
      alert('Failed to start screen sharing. Ensure Electron permissions are granted.');
    }
  } else {
    screenStream.getTracks().forEach(track => track.stop());
    screenStream = null;
    peerConnections.forEach(pc => {
      pc.getSenders().forEach(sender => {
        if (sender.track.kind === 'video' && sender.track.label.includes('screen')) {
          pc.removeTrack(sender);
        }
      });
    });
    document.getElementById('voice-status').textContent = 'Connected';
    console.log('Screen sharing stopped'); // Debug log
  }
}

// Create a peer connection
async function createPeerConnection(userId, targetPeerId, initiateOffer) {
  const pc = new RTCPeerConnection(configuration);
  peerConnections.set(userId, pc);

  localStream.getTracks().forEach(track => pc.addTrack(track, localStream));
  console.log(`Added ${localStream.getTracks().length} tracks to peer connection for ${userId}`);

  pc.onicecandidate = (event) => {
    if (event.candidate) {
      socket.emit('ice-candidate', {
        sessionId: currentVoiceSessionId,
        candidate: event.candidate,
        toUserId: userId,
        fromPeerId: `peer-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`
      });
    }
  };

  pc.oniceconnectionstatechange = (event) => {
    console.log(`ICE state for ${userId}: ${pc.iceConnectionState}`);
  };

  pc.ontrack = (event) => {
    console.log(`Received audio stream from ${userId}`); // New log
    const audioElement = document.createElement('audio');
    audioElement.srcObject = event.streams[0];
    audioElement.play().catch(e => console.error('Audio play failed:', e));
    document.body.appendChild(audioElement); // Append to body (manage in UI later)
  };

  if (initiateOffer) {
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    socket.emit('offer', {
      sessionId: currentVoiceSessionId,
      offer: pc.localDescription,
      toUserId: userId,
      fromPeerId: `peer-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`
    });
  }

  return pc;
}

// Handle incoming offer
async function handleOffer(data) {
  const pc = peerConnections.get(data.fromUserId) || await createPeerConnection(data.fromUserId, data.fromPeerId, false);
  await pc.setRemoteDescription(new RTCSessionDescription(data.offer));
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);
  socket.emit('answer', {
    sessionId: currentVoiceSessionId,
    answer: pc.localDescription,
    toUserId: data.fromUserId,
    fromPeerId: `peer-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`
  });
}

async function handleAnswer(data) {
  const pc = peerConnections.get(data.fromUserId);
  if (pc) {
    await pc.setRemoteDescription(new RTCSessionDescription(data.answer));
  }
}

async function handleIceCandidate(data) {
  const pc = peerConnections.get(data.fromUserId);
  if (pc) {
    await pc.addIceCandidate(new RTCIceCandidate(data.candidate));
  }
}

// Remove peer connection
function removePeerConnection(userId) {
  const pc = peerConnections.get(userId);
  if (pc) {
    pc.close();
    peerConnections.delete(userId);
  }
}

async function fetchDMConversations() {
  const token = localStorage.getItem('authToken');
  try {
    const response = await axios.get(`${BACKEND_URL}/api/direct-messages/conversations`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (response.data.success) {
      conversations = response.data.conversations;
      displayDMChannels(conversations);
    }
  } catch (error) {
    console.error('Fetch DM conversations failed', error);
  }
}

function displayDMChannels(conversations) {
  const dmChannelsList = document.getElementById('dm-channels-list');
  if (dmChannelsList) {
    dmChannelsList.innerHTML = '';
    if (conversations.length === 0) {
      dmChannelsList.innerHTML = '<p>Select a friend to start chatting...</p>';
      return;
    }
    conversations.forEach(conv => {
      const item = document.createElement('div');
      item.className = 'dm-channel-item';
      item.setAttribute('data-conversation-id', conv.conversationId);
      item.setAttribute('data-recipient-id', conv.user._id); // Store recipient ID
      item.innerHTML = `
        <img class="dm-channel-avatar" src="${conv.user.avatar || 'https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcTy1xykawc-SvbMIj-suZjw2OUmj8mGFvFPrA&s'}" onerror="this.src='https://cdn.pfps.gg/pfps/4909-default-discord.png';">
        <span>${conv.user.username}</span>
        <span class="timestamp">${conv.lastMessage ? new Date(conv.lastMessage.createdAt).toLocaleTimeString() : ''}</span>
        <span class="status ${conv.user.status || 'offline'}"></span>
      `;
      item.onclick = () => startDMChat(conv.conversationId, conv.user._id, conv.user.username);
      dmChannelsList.appendChild(item);
    });
  }
}

async function loadDMChat(conversationId, recipient) {
  selectedConversationId = conversationId;
  selectedChannelId = conversationId; // Sync with messaging logic
  document.getElementById('channel-topic').textContent = `DM with ${recipient.username}`;
  document.querySelectorAll('.dm-channel-item').forEach(item => item.classList.remove('active'));
  const selectedItem = document.querySelector(`.dm-channel-item[data-conversation-id="${conversationId}"]`);
  if (selectedItem) {
    selectedItem.classList.add('active'); // Highlight selected friend
  }

  const messagesDiv = document.getElementById('messages');
  messagesDiv.innerHTML = '<div>Loading messages...</div>';

  try {
    const response = await axios.get(`${BACKEND_URL}/api/direct-messages?recipient=${recipient._id}`, {
      headers: { Authorization: `Bearer ${localStorage.getItem('authToken')}` }
    });
    if (response.data.success) {
      messagesDiv.innerHTML = '';
      response.data.messages.forEach(message => displayDMMessage(message, recipient));
      socket.emit('join-dm', { conversationId, recipientId: recipient._id });
    }
  } catch (error) {
    console.error('Fetch DM messages failed', error);
    messagesDiv.innerHTML = '<div>Failed to load DM messages.</div>';
  }
}

function displayDMMessage(message, recipient) {
  const messagesDiv = document.getElementById('messages');
  const messageDiv = document.createElement('div');
  messageDiv.id = `message-${message._id}`;
  messageDiv.className = 'message';
  const isSender = message.author._id === JSON.parse(localStorage.getItem('user'))._id;
  messageDiv.innerHTML = `
    <span class="author" data-user-id="${message.author._id}">${message.author.username}</span>
    <span class="timestamp">${new Date(message.createdAt).toLocaleTimeString()}</span>
    <div class="content">${message.content}</div>
  `;
  if (isSender) {
    messageDiv.style.textAlign = 'right';
  }
  messagesDiv.appendChild(messageDiv);
  messagesDiv.scrollTop = messagesDiv.scrollHeight;
}

async function sendDMMessage() {
  const content = document.getElementById('message-input')?.value.trim() || '';
  if (!content || !selectedRecipientId) {
    console.log('Cannot send DM: No content or selectedRecipientId missing', { content, selectedRecipientId });
    return;
  }

  const token = localStorage.getItem('authToken');
  try {
    // API call to save the message (let backend handle socket emission)
    const response = await axios.post(`${BACKEND_URL}/api/direct-messages`, {
      content,
      recipientId: selectedRecipientId
    }, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (response.data.success) {
      document.getElementById('message-input').value = '';
      console.log('DM sent successfully, awaiting socket confirmation:', response.data);
    }
  } catch (error) {
    console.error('Send DM message failed', error.response?.data || error);
    alert(error.response?.data?.error || 'Failed to send DM');
  }
}

async function startDMChat(conversationId, recipientId, recipientUsername) {
  selectedConversationId = conversationId;
  document.getElementById('channel-topic').textContent = `DM with ${recipientUsername}`;
  document.querySelectorAll('.dm-channel-item').forEach(item => item.classList.remove('active'));
  const selectedItem = document.querySelector(`.dm-channel-item[data-conversation-id="${conversationId}"]`);
  if (selectedItem) {
    selectedItem.classList.add('active');
  }

  const messagesDiv = document.getElementById('messages');
  messagesDiv.innerHTML = '<div>Loading messages...</div>';
  document.getElementById('input-area').classList.remove('hidden'); // Show input area

  // Cleanup previous listeners
  socket.off('dm-received');
  socket.off('dm-sent');

  // Set up new listeners
  socket.on('dm-received', (data) => {
    if (data.recipient.id.toString() === recipientId.toString() || data.sender.id.toString() === recipientId.toString()) {
      displayDMMessage(data.message, data.sender);
    }
  });

  socket.on('dm-sent', (data) => {
    if (data.recipient.id.toString() === recipientId.toString()) {
      displayDMMessage(data.message, { _id: socket.userId, username: socket.username || localStorage.getItem('username') });
    }
  });

  try {
    const token = localStorage.getItem('authToken');
    const response = await axios.get(`${BACKEND_URL}/api/direct-messages?recipient=${recipientId}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (response.data.success) {
      messagesDiv.innerHTML = '';
      response.data.messages.forEach(message => displayDMMessage(message, { _id: recipientId, username: recipientUsername }));
      socket.emit('join-dm', { conversationId, recipientId });
    }
  } catch (error) {
    console.error('Fetch DM messages failed', error);
    messagesDiv.innerHTML = '<div>Failed to load DM messages.</div>';
  }
}

