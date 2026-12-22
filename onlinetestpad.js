(() => {
  if (globalThis.routerAiOtp) return;

  const questionSelector = '#testform :is(.otp-item-view-question[id^="dq_"], .otp-t-view-question)';
  const promptSelector = '.qtext, .otp-t-view-question-text, .otp-t-view-question-header';
  let snapshot;
  let matchScope;
  let clearMarker = () => {};
  let notice;
  let noticeTimer;

  function visible(element) {
    return element.getClientRects().length > 0;
  }

  function readable(element) {
    return (element.innerText || element.textContent || '').replace(/\s+/g, ' ').trim();
  }

  const genericSelector = 'fieldset, [role="listitem"], [data-question], [data-question-id], .question, .que, .quiz-question, .question-container, [role="radiogroup"]';
  const headingSelector = '.qtext, .question-text, .question-title, [data-question-text], legend, [role="heading"], h1, h2, h3, h4, p';

  function locate(anchor) {
    const otp = /(^|\.)onlinetestpad\.com$/.test(location.hostname);
    if (otp) {
      const blocks = [...document.querySelectorAll(questionSelector)].filter(visible);
      return anchor?.closest(questionSelector) || (blocks.length === 1 ? blocks[0] : null);
    }
    const root = anchor?.closest(genericSelector);
    if (root && root.querySelector(headingSelector)) return root;
    const parent = root?.parentElement?.closest(genericSelector);
    if (parent?.querySelector(headingSelector)) return parent;
    if (root?.matches('.question, .que, [data-question], .quiz-question')) return root;
    const form = anchor?.closest('form');
    if (form?.querySelector(headingSelector) && form.innerText.includes('?')) return form;
    return null;
  }

  function pickQuestion() {
    showStatus('Нажмите на текст нужного вопроса или Esc для отмены.');
    return new Promise((resolve) => {
      const controller = new AbortController();
      const timer = setTimeout(() => finish(null), 15000);
      function finish(root) {
        clearTimeout(timer);
        controller.abort();
        notice?.remove();
        resolve(root);
      }
      const options = { capture: true, signal: controller.signal };
      document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') finish(null);
      }, options);
      document.addEventListener('click', (event) => {
        if (!event.isTrusted) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        finish(locate(event.target));
      }, options);
    });
  }

  function identify(root) {
    if (!root?.isConnected || !visible(root)) return null;
    const area = root.querySelector('#d-q-ans-container') || root;
    if (root.querySelector('input[type=password], input[type=email], input[type=tel], input[autocomplete^="cc-"]')) return null;
    const promptNode = root.querySelector(promptSelector) || root.querySelector(headingSelector);
    const prompt = readable(promptNode || root);
    const media = [...root.querySelectorAll('img, canvas')].filter(visible);
    const images = media.map((element) => element.currentSrc || element.src || 'canvas');
    if ((!prompt && !images.length) || prompt.length > 6000) return null;
    const manual = { root, media, controls: [], current: [], question: { kind: 'manual', prompt: readable(root).slice(0, 6000), images } };
    if (root.querySelectorAll('fieldset, [role=radiogroup], [role=group], .question, .que, [data-question]').length > 1 ||
        root.querySelectorAll('legend, .question-text, h1, h2, h3, h4, [role=heading]').length > 1) return manual;
    if (area.querySelector('select, [contenteditable="true"]') || area.querySelectorAll('.rb-chk-container').length > 1) return manual;
    const native = [...area.querySelectorAll('input[type=radio], input[type=checkbox]')];
    const candidates = native.length ? native : [...area.querySelectorAll('[role=radio], [role=checkbox]')];
    const controls = candidates.filter((node) => visible(node) || [...(node.labels || [])].some(visible));
    if (!controls.length) {
      const fields = [...area.querySelectorAll('textarea, input[type=text], input:not([type]), input[type=number]')].filter(visible);
      if (fields.length !== 1 || !promptNode || fields[0].matches(':disabled, [readonly], [autocomplete]:not([autocomplete=off])')) return manual;
      const field = fields[0];
      const maxLength = field.maxLength >= 0 ? Math.min(field.maxLength, 1000) : 1000;
      return { root, media, controls: fields, current: [field.value], question: { kind: 'text', prompt, images, maxLength } };
    }
    const first = controls[0];
    const type = (node) => node.getAttribute('role') || node.type;
    const groups = new Set(controls.map((node) => node.closest('[maxcnt], [role=radiogroup]')));
    if (controls.length < 2 || controls.length > 30 || groups.size > 1 ||
        controls.some((node) => type(node) !== type(first) || node.matches(':disabled, [aria-disabled=true], a, button:not([type=button])') ||
          (type(first) === 'radio' && node.name !== first.name))) return manual;
    const maxChoices = Number(first.closest('[maxcnt]')?.getAttribute('maxcnt')) || 0;
    const options = controls.map((node) => {
      const label = node.labels?.[0] || node;
      const caption = node.getAttribute('aria-label') || readable(label) || node.nextSibling?.textContent?.trim() || '';
      const pictures = media.flatMap((image, i) => label.contains(image) ? [i + 1] : []);
      return pictures.length ? caption + ' [изображение ' + pictures.join(', ') + ']' : caption;
    });
    if (options.some((option) => !option) || options.join('').length > 10000) return manual;
    return {
      root, media, controls, current: controls.map(checked),
      question: { kind: type(first) === 'radio' ? 'single' : 'multiple', prompt, options, images, maxChoices },
    };
  }

  function checked(node) {
    return node.checked ?? (node.getAttribute('aria-checked') === 'true');
  }

  function rememberScope(root) {
    if (!root || root === document.body || root === document.documentElement) return null;
    return { root, text: readable(root) };
  }

  function normalize(text) {
    return text.normalize('NFC').replace(/\s+/gu, ' ').trim().toLowerCase();
  }

  function markAnswer(text) {
    if (!matchScope) return false;
    const { root, text: original } = matchScope;
    if (!root.isConnected || readable(root) !== original) return false;
    const expected = normalize(text);
    if (!expected) return false;

    const matches = [...root.querySelectorAll('button, label, li, [role], div, span, p, a, td')]
      .filter((node) => visible(node) && normalize(readable(node)) === expected);
    // Nested spans and their button count as one option.
    const options = matches.filter((node) => !matches.some((ancestor) => ancestor !== node && ancestor.contains(node)));
    if (options.length !== 1) return false;
    const option = options[0];
    const marker = 'routerai-' + crypto.getRandomValues(new Uint32Array(2)).join('-');
    const sheet = document.createElement('style');
    sheet.textContent = '.' + marker + '{outline:3px solid #00874c!important;outline-offset:2px!important;box-shadow:0 0 0 6px #46db923d!important}';
    document.head.append(sheet);
    option.classList.add(marker);
    const observer = new MutationObserver(() => {
      if (!option.isConnected || readable(root) !== original || normalize(readable(option)) !== expected) clearMarker();
    });
    observer.observe(root, { subtree: true, childList: true, characterData: true });
    clearMarker = () => {
      observer.disconnect();
      option.classList.remove(marker);
      sheet.remove();
      clearMarker = () => {};
    };
    return true;
  }

  let stopButton;

  function startAuto({ route, id }) {
    const here = location.origin + location.pathname;
    if (route && route !== here) {
      showStatus('Авто остановлено. Изменился адрес страницы.');
      return false;
    }
    if (stopButton?.isConnected) return here;
    stopButton = document.createElement('button');
    stopButton.type = 'button';
    stopButton.textContent = 'Остановить авто';
    Object.assign(stopButton.style, {
      position: 'fixed', inset: '16px 16px auto auto', zIndex: '2147483647',
      color: 'white', background: '#173c35', padding: '10px 14px',
      border: 'none', borderRadius: '8px', cursor: 'pointer', font: '14px system-ui',
    });
    stopButton.onclick = () => {
      stopButton.remove();
      void (globalThis.browser ?? globalThis.chrome).runtime.sendMessage({ stopAuto: id }).catch(() => {});
      showStatus('Авто остановлено.');
    };
    (document.fullscreenElement || document.body).append(stopButton);
    return here;
  }

  function uniqueQuestion() {
    const otp = /(^|\.)onlinetestpad\.com$/.test(location.hostname);
    const roots = [...document.querySelectorAll(otp ? questionSelector : genericSelector)].filter(visible);
    const outer = roots.filter(root => !roots.some(other => other !== root && other.contains(root)));
    return outer.length === 1 ? outer[0] : null;
  }

  async function advance(answer) {
    showStatus('Ответ заполнен. Ищу кнопку «Далее»…');
    for (let attempt = 0; attempt < 10; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 150));
      if (!stopButton.isConnected) return false;
      const current = identify(uniqueQuestion());
      if (current?.root !== snapshot.root || JSON.stringify(current.question) !== JSON.stringify(snapshot.question) ||
          current.controls.some((control, i) => control !== snapshot.controls[i]) ||
          current.current.some((value, i) => value !== (answer.text ?? answer.choices.includes(i + 1)))) break;
      const scope = current.root.closest('form, #testform, [data-quiz], .quiz, .test-container') || current.root;
      if (scope.querySelector('input[type=password], input[type=email], input[type=tel]')) break;
      const buttons = [...scope.querySelectorAll('button, input[type=button], input[type=submit], [role=button]')].filter(node => {
        const label = node instanceof HTMLInputElement ? node.value.trim() : readable(node);
        return /^(далее|следующий вопрос|next|next question)\s*[→›»]?$/i.test(label) &&
          visible(node) && getComputedStyle(node).visibility === 'visible' && getComputedStyle(node).opacity !== '0' &&
          !node.closest('[inert], [aria-hidden=true]') && (!node.form || node.form === scope) &&
          !/finish|final|complete|заверш|отправ/i.test([node.id, node.name, node.title, node.getAttribute('aria-label')].join(' '));
      });
      if (buttons.length > 1) break;
      const next = buttons[0];
      if (next && !next.matches(':disabled, [aria-disabled=true]')) {
        next.click();
        return true;
      }
    }
    showStatus('Авто остановлено. Проверьте ответ и перейдите дальше вручную.');
    return false;
  }

  async function waitNext() {
    for (let attempt = 0; attempt < 30; attempt++) {
      if (!stopButton.isConnected) return false;
      const current = identify(uniqueQuestion());
      if (current && JSON.stringify(current.question) !== JSON.stringify(snapshot.question)) return true;
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    showStatus('Авто остановлено. Новый вопрос не обнаружен.');
    return false;
  }

  async function capture(auto = false) {
    notice?.remove();
    clearMarker();
    matchScope = null;
    snapshot = null;
    const prompt = window.getSelection()?.toString().trim().slice(0, 6000);
    if (prompt && !auto) {
      const common = window.getSelection().getRangeAt(0).commonAncestorContainer;
      const element = common.nodeType === Node.ELEMENT_NODE ? common : common.parentElement;
      matchScope = rememberScope(locate(element) || element.closest('section, article, form') || element);
      return { kind: 'manual', prompt, images: [] };
    }
    const hovered = document.querySelectorAll(':hover');
    const root = auto ? uniqueQuestion() : locate(hovered[hovered.length - 1]) || await pickQuestion();
    snapshot = identify(root);
    if (!snapshot) return null;
    matchScope = rememberScope(root);
    if (snapshot.media.length > 6) return { imageError: true };
    try {
      const images = [];
      for (const element of snapshot.media) {
        try {
          images.push(await studyImage(element));
        } catch {
          if (!element.currentSrc) throw new Error('Image unavailable');
          const copy = new Image();
          copy.crossOrigin = 'anonymous';
          copy.referrerPolicy = 'no-referrer';
          copy.src = element.currentSrc;
          images.push(await studyImage(copy));
        }
      }
      return { ...snapshot.question, images };
    } catch {
      return { imageError: true };
    }
  }

  function fill(answer) {
    const current = identify(snapshot?.root);
    if (!snapshot || !current || current.root !== snapshot.root ||
        JSON.stringify(current.question) !== JSON.stringify(snapshot.question) ||
        current.controls.some((control, index) => control !== snapshot.controls[index]) ||
        current.current.some((value, index) => value !== snapshot.current[index])) return 'changed';

    const { controls, question } = current;
    if (answer.choices?.some((choice) => [...(controls[choice - 1].labels || [])]
      .some((label) => label.querySelector('input[type="text"], input:not([type]), textarea')))) return 'needs-text';
    if (question.kind === 'text') {
      const field = controls[0];
      const prototype = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, 'value').set.call(field, answer.text);
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.dispatchEvent(new Event('change', { bubbles: true }));
      return field.isConnected && field.value === answer.text ? 'filled' : 'blocked';
    }

    if (question.kind === 'single') {
      const selected = controls[answer.choices[0] - 1];
      if (!checked(selected)) selected.click();
      return selected.isConnected && checked(selected) ? 'filled' : 'blocked';
    }

    const selected = new Set(answer.choices);
    for (const expected of [false, true]) {
      for (const [index, control] of controls.entries()) {
        if (!control.isConnected || control.matches(':disabled')) return 'blocked';
        if (selected.has(index + 1) === expected && checked(control) !== expected) control.click();
      }
    }
    return controls.every((control, index) => control.isConnected && checked(control) === selected.has(index + 1))
      ? 'filled'
      : 'blocked';
  }

  function showStatus(text) {
    clearTimeout(noticeTimer);
    if (!notice?.isConnected) {
      notice = document.createElement('div');
      notice.setAttribute('role', 'status');
      Object.assign(notice.style, {
        position: 'fixed', inset: 'auto 16px 16px auto', zIndex: '2147483647',
        maxWidth: 'min(360px, calc(100vw - 32px))', padding: '10px 14px',
        color: '#fff', background: '#173c35', borderRadius: '8px',
        font: '14px/1.45 system-ui, sans-serif', pointerEvents: 'none',
      });
      (document.fullscreenElement || document.body).append(notice);
    }
    notice.textContent = text;
    noticeTimer = setTimeout(() => notice.remove(), text.endsWith('…') ? 30000 : text.includes('Esc') ? 15000 : 6500);
  }

  function showAnswer({ message, text, changed }) {
    clearTimeout(noticeTimer);
    notice?.remove();
    notice = document.createElement('div');
    notice.style.cssText = 'all:initial;position:fixed;right:14px;bottom:14px;z-index:2147483647';
    const shadow = notice.attachShadow({ mode: 'closed' });
    const card = document.createElement('section');
    card.style.cssText = 'width:min(310px,80vw);padding:14px;background:#f4faf8;color:#163c34;border:1px solid #8daea7;border-radius:12px;box-shadow:0 6px 26px #0003;font:14px/1.45 system-ui';
    const heading = document.createElement('strong');
    heading.textContent = !changed && markAnswer(text) ? 'Вариант выделен зелёной рамкой' : message;
    const body = document.createElement('div');
    body.style.cssText = 'margin:8px 0;white-space:pre-wrap;overflow-wrap:anywhere;max-height:32vh;overflow:auto;user-select:text';
    body.textContent = text;
    const copy = document.createElement('button');
    copy.textContent = 'Скопировать';
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(text);
        copy.textContent = 'Скопировано';
      } catch {
        copy.textContent = 'Выделите текст и нажмите Ctrl+C';
      }
    };
    const close = document.createElement('button');
    close.textContent = 'Закрыть';
    close.onclick = () => {
      clearMarker();
      notice.remove();
    };
    for (const button of [copy, close]) {
      button.type = 'button';
      button.style.cssText = 'background:#16594b;color:white;padding:6px 10px;margin:2px;border:0;border-radius:6px;cursor:pointer;font:inherit';
      button.onmousedown = (event) => event.preventDefault();
    }
    card.append(heading, body, copy, close);
    shadow.append(card);
    (document.fullscreenElement || document.body).append(notice);
  }

  globalThis.routerAiOtp = (action, data) => {
    if (action === 'startAuto') return startAuto(data);
    if (action === 'stopAuto') { stopButton?.remove(); return null; }
    if (action === 'captureAuto') return capture(true);
    if (action === 'fillAuto') return stopButton?.isConnected ? fill(data) : 'stopped';
    if (action === 'advance') return advance(data);
    if (action === 'waitNext') return waitNext();
    if (action === 'capture') return capture();
    if (action === 'answer') return showAnswer(data);
    if (action === 'fill') return fill(data);
    if (action === 'status') showStatus(data);
    return null;
  };
})();
