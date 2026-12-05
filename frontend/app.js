// Configuration
// Local (docker-compose ou arquivo): API em localhost:8000.
// Hospedado (ex.: Vercel): API na mesma origem, em modo demonstracao.
const IS_LOCAL = ['localhost', '127.0.0.1', ''].includes(window.location.hostname);
const IS_DEMO = !IS_LOCAL;
let API_URL = IS_LOCAL ? 'http://localhost:8000' : window.location.origin;
let currentPhoneNumber = randomPhoneNumber();

// Numero ficticio novo a cada carregamento (local e demo): reaproveitar o mesmo
// numero cai em conversa ja encerrada (qualified/rejected) ou expirada, e a API
// recusa novas mensagens. Na demo, tambem evita interferencia entre visitantes.
function randomPhoneNumber() {
    const digits = Array.from({ length: 8 }, () => Math.floor(Math.random() * 10)).join('');
    return `55119${digits}`;
}

// DOM Elements
const phoneNumberInput = document.getElementById('phoneNumber');
const apiUrlInput = document.getElementById('apiUrl');
const messageInput = document.getElementById('messageInput');
const sendBtn = document.getElementById('sendBtn');
const checkStatusBtn = document.getElementById('checkStatusBtn');
const newConversationBtn = document.getElementById('newConversationBtn');
const chatMessages = document.getElementById('chatMessages');
const statusBadge = document.getElementById('statusBadge');
const conversationStatus = document.getElementById('conversationStatus');
const funnelStep = document.getElementById('funnelStep');
const conversationName = document.getElementById('conversationName');
const conversationAge = document.getElementById('conversationAge');
const conversationReason = document.getElementById('conversationReason');

// Initialize
document.addEventListener('DOMContentLoaded', () => {
    phoneNumberInput.value = currentPhoneNumber;
    apiUrlInput.value = API_URL;

    if (IS_DEMO) {
        document.getElementById('demoBanner').hidden = false;
    }
    
    phoneNumberInput.addEventListener('change', (e) => {
        currentPhoneNumber = e.target.value;
    });
    
    apiUrlInput.addEventListener('change', (e) => {
        API_URL = e.target.value;
    });
    
    sendBtn.addEventListener('click', sendMessage);
    checkStatusBtn.addEventListener('click', checkStatus);
    newConversationBtn.addEventListener('click', newConversation);
    
    messageInput.addEventListener('keypress', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            sendMessage();
        }
    });
    
    // Check initial status
    checkStatus();
});

async function sendMessage() {
    const message = messageInput.value.trim();
    
    if (!message) {
        return;
    }
    
    if (!currentPhoneNumber) {
        showError('Por favor, informe um número de telefone');
        return;
    }
    
    // Disable input while sending
    setLoading(true);
    
    // Add user message to chat
    addMessage('user', message);
    messageInput.value = '';
    
    try {
        const response = await fetch(`${API_URL}/conversations/${currentPhoneNumber}/messages`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                content: message
            })
        });
        
        if (!response.ok) {
            const errorData = await response.json().catch(() => ({ message: response.statusText }));
            throw new Error(errorData.message || `Erro ${response.status}: ${response.statusText}`);
        }
        
        const data = await response.json();
        
        // Add assistant response to chat
        if (data.content) {
            addMessage('assistant', data.content);
        }
        
        // Update conversation info
        updateConversationInfo(data.conversation);
        
    } catch (error) {
        console.error('Error sending message:', error);
        addMessage('system', `Erro: ${error.message}`);
        showError(error.message);
    } finally {
        setLoading(false);
        messageInput.focus();
    }
}

function newConversation() {
    currentPhoneNumber = randomPhoneNumber();
    phoneNumberInput.value = currentPhoneNumber;
    chatMessages.innerHTML = '';
    addMessage('system', 'Nova conversa iniciada. Digite uma mensagem para começar.');
    resetConversationInfo();
}

async function checkStatus() {
    if (!currentPhoneNumber) {
        showError('Por favor, informe um número de telefone');
        return;
    }
    
    setLoading(true);
    
    try {
        const response = await fetch(`${API_URL}/conversations/${currentPhoneNumber}/status`);
        
        if (!response.ok) {
            if (response.status === 404) {
                // Conversation doesn't exist yet
                resetConversationInfo();
                return;
            }
            throw new Error(`Erro ${response.status}: ${response.statusText}`);
        }
        
        const data = await response.json();
        updateConversationInfo(data);
        
    } catch (error) {
        console.error('Error checking status:', error);
        showError(error.message);
    } finally {
        setLoading(false);
    }
}

function addMessage(role, content) {
    const messageDiv = document.createElement('div');
    messageDiv.className = `message ${role}`;
    
    const contentDiv = document.createElement('div');
    contentDiv.className = 'message-content';
    contentDiv.textContent = content;
    
    const timeDiv = document.createElement('div');
    timeDiv.className = 'message-time';
    timeDiv.textContent = new Date().toLocaleTimeString('pt-BR');
    
    messageDiv.appendChild(contentDiv);
    messageDiv.appendChild(timeDiv);
    
    chatMessages.appendChild(messageDiv);
    
    // Scroll to bottom
    chatMessages.scrollTop = chatMessages.scrollHeight;
}

const STATUS_PT = {
    active: 'Ativa',
    expired: 'Expirada',
    qualified: 'Qualificada',
    rejected: 'Rejeitada',
    // Texto do PRD §5 (F05); trava do envio e estilo próprio ficam com a F05.
    abuse: 'Encerrada por abuso'
};

const STAGE_PT = {
    collect_name: 'Coletando nome',
    collect_age: 'Coletando idade',
    collect_purchase_reason: 'Coletando motivo',
    qualified: 'Qualificada',
    rejected: 'Rejeitada'
};

function updateConversationInfo(conversation) {
    if (!conversation) {
        resetConversationInfo();
        return;
    }
    
    // Update status badge
    const status = conversation.status || 'unknown';
    const statusLabel = STATUS_PT[status] || status;
    statusBadge.textContent = statusLabel;
    statusBadge.className = 'status-badge ' + status;
    
    // Update info panel
    conversationStatus.textContent = statusLabel;
    funnelStep.textContent = STAGE_PT[conversation.funnelStep] || conversation.funnelStep || '-';
    
    const variables = conversation.variables || {};
    conversationName.textContent = variables.name || '-';
    conversationAge.textContent = variables.age ? `${variables.age} anos` : '-';
    conversationReason.textContent = variables.purchaseReason || '-';
}

function resetConversationInfo() {
    statusBadge.textContent = 'Desconectado';
    statusBadge.className = 'status-badge';
    conversationStatus.textContent = '-';
    funnelStep.textContent = '-';
    conversationName.textContent = '-';
    conversationAge.textContent = '-';
    conversationReason.textContent = '-';
}

function setLoading(loading) {
    if (loading) {
        sendBtn.disabled = true;
        checkStatusBtn.disabled = true;
        messageInput.disabled = true;
        document.body.classList.add('loading');
    } else {
        sendBtn.disabled = false;
        checkStatusBtn.disabled = false;
        messageInput.disabled = false;
        document.body.classList.remove('loading');
    }
}

function showError(message) {
    const errorDiv = document.createElement('div');
    errorDiv.className = 'error-message';
    errorDiv.textContent = message;
    
    chatMessages.appendChild(errorDiv);
    
    // Scroll to bottom
    chatMessages.scrollTop = chatMessages.scrollHeight;
    
    // Remove error after 5 seconds
    setTimeout(() => {
        errorDiv.remove();
    }, 5000);
}
