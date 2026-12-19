import './images.js';
import { askRouter, userContent, defaultModel, describeRouterError, getConnection } from './routerai.js';
const extension = globalThis.browser ?? globalThis.chrome;
const { local, session } = extension.storage;

const settings = document.querySelector('#settings');
const credentials = document.querySelector('#credentials');
const keyInput = document.querySelector('#key');
const modelInput = document.querySelector('#model');
const keyStatus = document.querySelector('#key-status');
const question = document.querySelector('#question');
const ask = document.querySelector('#ask');
const status = document.querySelector('#status');
const result = document.querySelector('#result');
const answer = document.querySelector('#answer');

const files = document.querySelector('#files');
const previews = document.querySelector('#previews');
const attachments = new Set();

async function addImages(batch) {
  if (ask.disabled) return;
  ask.disabled = true;
  files.disabled = true;
  status.textContent = '';
  try {
    for (const file of batch) {
      if (attachments.size >= 6 || file.size > 10 * 1024 * 1024 ||
          !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
        status.textContent = 'Допускается до 6 картинок PNG, JPEG или WebP по 10 МБ каждая.';
        break;
      }
      const bitmap = await createImageBitmap(file);
      const image = new Image();
      try {
        image.src = await studyImage(bitmap);
      } finally {
        bitmap.close();
      }
      image.width = 70;
      image.alt = file.name;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'secondary';
      remove.title = 'Удалить картинку';
      remove.append(image, ' ×');
      remove.onclick = () => {
        attachments.delete(image);
        remove.remove();
      };
      attachments.add(image);
      previews.append(remove);
    }
  } catch {
    status.textContent = 'Не удалось прочитать картинку.';
  } finally {
    files.value = '';
    files.disabled = false;
    ask.disabled = false;
  }
}

files.onchange = () => addImages([...files.files]);
question.onpaste = (event) => {
  const images = [...event.clipboardData.files].filter((file) => file.type.startsWith('image/'));
  if (images.length) {
    event.preventDefault();
    addImages(images);
  }
};

async function loadSettings() {
  const [{ apiKey }, { model }] = await Promise.all([
    session.get('apiKey'),
    local.get('model'),
  ]);
  modelInput.value = model || defaultModel;
  keyStatus.textContent = apiKey ? 'Ключ сохранён до перезапуска браузера.' : 'Добавьте ключ для отправки запросов.';
  settings.open = !apiKey;
}

credentials.addEventListener('submit', async (event) => {
  event.preventDefault();
  const apiKey = keyInput.value.trim();
  const model = modelInput.value.trim();

  if (!model || /\s/.test(model)) {
    keyStatus.textContent = 'Укажите ID модели из каталога RouterAI без пробелов.';
    return;
  }
  if (apiKey && !/^[\x21-\x7e]+$/.test(apiKey)) {
    keyStatus.textContent = 'Вставьте ключ целиком, без пробелов и переносов.';
    return;
  }

  try {
    await local.set({ model });
    if (apiKey) await session.set({ apiKey });
    keyInput.value = '';
    const saved = await session.get('apiKey');
    keyStatus.textContent = saved.apiKey
      ? 'Ключ сохранён до перезапуска браузера.'
      : 'Модель сохранена. Добавьте ключ для отправки запросов.';
  } catch {
    keyStatus.textContent = 'Chrome не смог сохранить настройки.';
  }
});

document.querySelector('#forget').addEventListener('click', async () => {
  try {
    await session.remove('apiKey');
    keyInput.value = '';
    keyStatus.textContent = 'Ключ удалён из расширения.';
  } catch {
    keyStatus.textContent = 'Chrome не смог удалить ключ.';
  }
});

document.querySelector('#read-selection').addEventListener('click', async () => {
  try {
    const [tab] = await extension.tabs.query({ active: true, currentWindow: true });
    const [selection] = await extension.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => (window.getSelection()?.toString() || '').trim().slice(0, 6001),
    });
    if (!selection?.result || selection.error) {
      status.textContent = 'Выделите текст на странице либо вставьте его вручную.';
      return;
    }
    question.value = selection.result.slice(0, question.maxLength);
    status.textContent = selection.result.length > question.maxLength
      ? 'Вставлены первые 6000 символов. Проверьте, что вопрос поместился.'
      : 'Выделение добавлено.';
    question.focus();
  } catch {
    status.textContent = 'Откройте панель значком расширения на нужной вкладке или вставьте текст вручную.';
  }
});

document.querySelector('#question-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (ask.disabled) return;
  const text = question.value.trim();
  if ((!text && !attachments.size) || text.length > question.maxLength) {
    status.textContent = 'Введите вопрос до 6000 символов или добавьте картинку.';
    return;
  }

  ask.disabled = true;
  result.hidden = true;
  answer.textContent = '';
  status.textContent = 'Запрашиваю ответ…';

  const content = userContent(text || 'Реши задание на изображении.', [...attachments].map((image) => image.src));
  try {
    const connection = await getConnection();
    if (!connection.apiKey) {
      settings.open = true;
      status.textContent = 'Введите и сохраните личный API-ключ RouterAI.';
      keyInput.focus();
      return;
    }

    answer.textContent = await askRouter(connection, [
      { role: 'system', content: 'Разбери учебный вопрос. В первой строке укажи подходящий вариант или краткий ответ, затем объясни ход решения по-русски. Если текста недостаточно или ты не уверен, прямо укажи это.' },
      { role: 'user', content },
    ]);
    result.hidden = false;
    status.textContent = '';
    result.focus();
  } catch (error) {
    status.textContent = describeRouterError(error);
  } finally {
    ask.disabled = false;
  }
});

loadSettings().catch(() => {
  keyStatus.textContent = 'Chrome не смог прочитать настройки.';
});
