(() => {
  const STORAGE_KEY_MOTO_CONFIG = 'motoboys_config_v2';
  const STORAGE_KEY_MOTO_SEMANAS = 'motoboys_semanas_v1';
  const STORAGE_KEY_MOTO_UNLOCK_PIN = 'motoboys_device_unlocked_pin_v1';

  const FIRESTORE_MOTO_CONFIG_COLLECTION = 'motoboys_config';
  const FIRESTORE_MOTO_SEMANAS_COLLECTION = 'motoboys_semanas';

  // Mesmo projeto Firebase do restaurante (em coleções exclusivas de motoboys)
  const FIREBASE_CONFIG = {
    apiKey: 'AIzaSyDyASg7Uco8QXz2xX1iSQLpvHemHUhkJDU',
    authDomain: 'daily-shops-restaurant.firebaseapp.com',
    projectId: 'daily-shops-restaurant',
    storageBucket: 'daily-shops-restaurant.firebasestorage.app',
    messagingSenderId: '543308589335',
    appId: '1:543308589335:web:3114393ee5bb396986af52',
    measurementId: 'G-1W0PTXL8GT'
  };

  const DIAS_SEMANA_MOTO = ['Quinta', 'Sexta', 'Sábado', 'Domingo', 'Segunda', 'Terça', 'Quarta'];

  // PIN desativado por padrão (abre direto sem senha, mas pode ativar no botão 🔑 PIN)
  const DEFAULT_MOTO_CONFIG = {
    motoboys: [
      { id: 'fabinho', nome: 'Fabinho', tipo: 'Fixo', ativo: true },
      { id: 'maca', nome: 'Maca', tipo: 'Fixo', ativo: true },
      { id: 'big', nome: 'Big', tipo: 'Fixo', ativo: true }
    ],
    pin: '1234',
    pinAtivo: false
  };

  const currencyFormatter = new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL'
  });

  let dbFirestore = null;
  let motoConfig = JSON.parse(JSON.stringify(DEFAULT_MOTO_CONFIG));
  let motoSemanasMap = {};
  let semanaMotoAtualId = '';
  let motoDesbloqueadoSessao = false;

  function round2(num) {
    return Math.round((Number(num) + Number.EPSILON) * 100) / 100;
  }

  function parseMoeda(valorStr) {
    if (typeof valorStr === 'number') return round2(valorStr);
    if (!valorStr) return 0;
    let limpo = String(valorStr).trim().replace(/[^\d.,-]/g, '');
    if (!limpo) return 0;
    if (limpo.includes('.') && limpo.includes(',')) {
      limpo = limpo.replace(/\./g, '').replace(',', '.');
    } else if (limpo.includes(',')) {
      limpo = limpo.replace(',', '.');
    }
    const parsed = parseFloat(limpo);
    return Number.isFinite(parsed) && parsed >= 0 ? round2(parsed) : 0;
  }

  function formatarMoeda(valor) {
    return currencyFormatter.format(round2(valor || 0));
  }

  function formatarNumeroInput(valor) {
    const num = round2(valor || 0);
    if (num === 0) return '';
    return num.toLocaleString('pt-BR', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
  }

  function escaparHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function dataLocalParaISO(dateObj) {
    const ano = dateObj.getFullYear();
    const mes = String(dateObj.getMonth() + 1).padStart(2, '0');
    const dia = String(dateObj.getDate()).padStart(2, '0');
    return `${ano}-${mes}-${dia}`;
  }

  function isoParaDataLocal(isoStr) {
    const [ano, mes, dia] = String(isoStr).split('-').map(Number);
    return new Date(ano, (mes || 1) - 1, dia || 1);
  }

  function adicionarDiasISO(isoStr, dias) {
    const d = isoParaDataLocal(isoStr);
    d.setDate(d.getDate() + dias);
    return dataLocalParaISO(d);
  }

  function obterInicioSemanaQuintaISO(dateObj = new Date()) {
    const d = new Date(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate());
    const offset = (d.getDay() - 4 + 7) % 7; // 4 = Quinta-feira
    d.setDate(d.getDate() - offset);
    return dataLocalParaISO(d);
  }

  function indiceDiaNaSemanaQuinta(dateObj = new Date()) {
    return (dateObj.getDay() - 4 + 7) % 7;
  }

  function formatarDiaMesCurto(isoStr) {
    if (!isoStr || !isoStr.includes('-')) return '';
    const [, mes, dia] = isoStr.split('-');
    return `${dia}/${mes}`;
  }

  function atualizarBadgeNuvem(status, texto) {
    const badge = document.getElementById('syncStatusBadge');
    if (!badge) return;
    badge.className = `sync-badge sync-${status}`;
    badge.textContent = texto;
  }

  function mostrarToast(mensagem, tipo = 'success') {
    const container = document.getElementById('toastContainer');
    if (!container) return;
    const toast = document.createElement('div');
    toast.className = `toast ${tipo}`;
    toast.textContent = mensagem;
    container.appendChild(toast);
    setTimeout(() => toast.remove(), 3200);
  }

  function criarSemanaMotoVazia(inicioISO) {
    const sem = {
      id: inicioISO,
      inicioISO,
      fimISO: adicionarDiasISO(inicioISO, 6),
      dias: {},
      saldoAnterior: {},
      vales: [],
      status: {},
      atualizadoEm: new Date().toISOString()
    };
    motoConfig.motoboys.forEach((m) => {
      sem.dias[m.id] = [0, 0, 0, 0, 0, 0, 0];
      sem.saldoAnterior[m.id] = 0;
      sem.status[m.id] = 'aberto';
    });
    return sem;
  }

  function normalizarSemanaMoto(raw, idFallback) {
    const inicioISO = String(raw?.inicioISO || raw?.id || idFallback).slice(0, 10);
    const sem = {
      id: inicioISO,
      inicioISO,
      fimISO: adicionarDiasISO(inicioISO, 6),
      dias: (raw && typeof raw.dias === 'object' && raw.dias) ? { ...raw.dias } : {},
      saldoAnterior: (raw && typeof raw.saldoAnterior === 'object' && raw.saldoAnterior) ? { ...raw.saldoAnterior } : {},
      vales: Array.isArray(raw?.vales) ? raw.vales.map((v) => ({
        id: String(v.id || `vale-${Date.now()}`),
        motoId: String(v.motoId || ''),
        dia: String(v.dia || 'Quarta'),
        valor: round2(v.valor || 0),
        motivo: String(v.motivo || 'Vale / Desconto')
      })) : [],
      status: (raw && typeof raw.status === 'object' && raw.status) ? { ...raw.status } : {},
      atualizadoEm: raw?.atualizadoEm || new Date().toISOString()
    };

    Object.keys(sem.dias).forEach((mId) => {
      const arr = Array.isArray(sem.dias[mId]) ? sem.dias[mId] : [];
      sem.dias[mId] = Array.from({ length: 7 }, (_, i) => round2(arr[i] || 0));
    });

    motoConfig.motoboys.forEach((m) => {
      if (!sem.dias[m.id]) sem.dias[m.id] = [0, 0, 0, 0, 0, 0, 0];
      if (sem.saldoAnterior[m.id] === undefined) sem.saldoAnterior[m.id] = 0;
      if (!sem.status[m.id]) sem.status[m.id] = 'aberto';
    });

    return sem;
  }

  function obterSemanaMotoAtual() {
    if (!motoSemanasMap[semanaMotoAtualId]) {
      motoSemanasMap[semanaMotoAtualId] = criarSemanaMotoVazia(semanaMotoAtualId);
    } else {
      motoSemanasMap[semanaMotoAtualId] = normalizarSemanaMoto(motoSemanasMap[semanaMotoAtualId], semanaMotoAtualId);
    }
    return motoSemanasMap[semanaMotoAtualId];
  }

  function motoboysVisiveisNaSemana(semana) {
    const lista = [];
    motoConfig.motoboys.forEach((m) => {
      const temMovimento =
        (semana.dias[m.id] && semana.dias[m.id].some((v) => v > 0)) ||
        (semana.saldoAnterior[m.id] || 0) > 0 ||
        semana.vales.some((v) => v.motoId === m.id);
      if (m.ativo !== false || temMovimento) {
        lista.push(m);
      }
    });
    return lista;
  }

  function calcularResumoMotoSemana(semana, motoId) {
    const diasArr = Array.isArray(semana.dias[motoId]) ? semana.dias[motoId] : [0, 0, 0, 0, 0, 0, 0];
    const bruto = round2(diasArr.reduce((acc, v) => acc + (Number(v) || 0), 0));
    const diasTrabalhados = diasArr.filter((v) => Number(v) > 0).length;
    const anterior = round2(semana.saldoAnterior[motoId] || 0);
    const vales = round2(
      semana.vales
        .filter((v) => v.motoId === motoId)
        .reduce((acc, v) => acc + (Number(v.valor) || 0), 0)
    );
    const liquido = round2(bruto + anterior - vales);
    const status = semana.status[motoId] || 'aberto';
    return { bruto, diasTrabalhados, anterior, vales, liquido, status };
  }

  function motoEstaDesbloqueado() {
    if (!motoConfig.pinAtivo) return true;
    if (motoDesbloqueadoSessao) return true;
    const pinSalvoAparelho = localStorage.getItem(STORAGE_KEY_MOTO_UNLOCK_PIN);
    return Boolean(pinSalvoAparelho && pinSalvoAparelho === String(motoConfig.pin));
  }

  // Persistência Local
  function carregarDadosLocais() {
    try {
      const rawCfg = localStorage.getItem(STORAGE_KEY_MOTO_CONFIG);
      if (rawCfg) {
        const parsedCfg = JSON.parse(rawCfg);
        if (parsedCfg && Array.isArray(parsedCfg.motoboys) && parsedCfg.motoboys.length > 0) {
          motoConfig = {
            motoboys: parsedCfg.motoboys,
            pin: String(parsedCfg.pin || '1234'),
            pinAtivo: Boolean(parsedCfg.pinAtivo)
          };
        }
      }

      const rawSem = localStorage.getItem(STORAGE_KEY_MOTO_SEMANAS);
      if (rawSem) {
        const parsedSem = JSON.parse(rawSem);
        if (parsedSem && typeof parsedSem === 'object') {
          motoSemanasMap = {};
          Object.keys(parsedSem).forEach((k) => {
            motoSemanasMap[k] = normalizarSemanaMoto(parsedSem[k], k);
          });
        }
      }
    } catch (err) {
      console.error('Erro ao ler dados locais de motoboys:', err);
    }
  }

  function salvarDadosLocais() {
    localStorage.setItem(STORAGE_KEY_MOTO_CONFIG, JSON.stringify(motoConfig));
    localStorage.setItem(STORAGE_KEY_MOTO_SEMANAS, JSON.stringify(motoSemanasMap));
  }

  // Firebase Firestore em Tempo Real
  function iniciarSincronizacaoNuvem() {
    if (typeof window.firebase === 'undefined') {
      atualizarBadgeNuvem('offline', '🟡 Modo Local');
      return;
    }

    try {
      if (!firebase.apps.length) {
        firebase.initializeApp(FIREBASE_CONFIG);
      }
      dbFirestore = firebase.firestore();
      dbFirestore.enablePersistence({ synchronizeTabs: true }).catch(() => {});

      dbFirestore.collection(FIRESTORE_MOTO_CONFIG_COLLECTION).doc('default').onSnapshot(
        async (docSnap) => {
          atualizarBadgeNuvem('online', '🟢 Nuvem Sincronizada');
          if (docSnap.exists) {
            const data = docSnap.data();
            if (data && Array.isArray(data.motoboys) && data.motoboys.length > 0) {
              motoConfig = {
                motoboys: data.motoboys,
                pin: String(data.pin || '1234'),
                pinAtivo: Boolean(data.pinAtivo)
              };
              salvarDadosLocais();
              renderizar();
            }
          } else if (docSnap.metadata && docSnap.metadata.fromCache === false) {
            await salvarMotoConfigNoBanco();
          }
        },
        (err) => {
          console.warn('Aviso Firestore motoboys_config:', err);
          atualizarBadgeNuvem('offline', '🟡 Modo Local');
        }
      );

      dbFirestore.collection(FIRESTORE_MOTO_SEMANAS_COLLECTION).onSnapshot(
        (snapshot) => {
          atualizarBadgeNuvem('online', '🟢 Nuvem Sincronizada');
          snapshot.forEach((doc) => {
            motoSemanasMap[doc.id] = normalizarSemanaMoto(doc.data(), doc.id);
          });
          salvarDadosLocais();
          renderizar();
        },
        (err) => console.warn('Aviso Firestore motoboys_semanas:', err)
      );
    } catch (err) {
      console.warn('Erro ao inicializar Firebase:', err);
      atualizarBadgeNuvem('offline', '🟡 Modo Local');
    }
  }

  async function salvarMotoConfigNoBanco() {
    const payload = {
      ...motoConfig,
      atualizadoEm: new Date().toISOString()
    };
    salvarDadosLocais();
    renderizar();

    if (dbFirestore) {
      try {
        await dbFirestore.collection(FIRESTORE_MOTO_CONFIG_COLLECTION).doc('default').set(payload);
      } catch (err) {
        console.error('Erro ao salvar config motoboys:', err);
      }
    }
  }

  async function salvarSemanaMotoNoBanco(semana) {
    const normalizada = normalizarSemanaMoto({
      ...semana,
      atualizadoEm: new Date().toISOString()
    }, semana.id);

    motoSemanasMap[normalizada.id] = normalizada;
    salvarDadosLocais();
    renderizar();

    if (dbFirestore) {
      try {
        await dbFirestore.collection(FIRESTORE_MOTO_SEMANAS_COLLECTION).doc(normalizada.id).set(normalizada);
      } catch (err) {
        console.error('Erro ao salvar semana motoboys na nuvem:', err);
        mostrarToast('Salvo no aparelho (sincronizará quando conectar).', 'error');
      }
    }
  }

  // Referências DOM
  const motoPinLockCard = document.getElementById('motoPinLockCard');
  const motoUnlockedContent = document.getElementById('motoUnlockedContent');
  const formDesbloquearMoto = document.getElementById('formDesbloquearMoto');
  const inputMotoPin = document.getElementById('inputMotoPin');
  const chkLembrarDispositivoMoto = document.getElementById('chkLembrarDispositivoMoto');

  const modalMotoDia = document.getElementById('modalMotoDia');
  const formModalMotoDia = document.getElementById('formModalMotoDia');
  const selectMotoDiaSemana = document.getElementById('selectMotoDiaSemana');
  const inputsMotoDiaContainer = document.getElementById('inputsMotoDiaContainer');

  const modalMotoVale = document.getElementById('modalMotoVale');
  const formModalMotoVale = document.getElementById('formModalMotoVale');
  const motoValeSelect = document.getElementById('motoValeSelect');
  const motoValeDia = document.getElementById('motoValeDia');
  const motoValeValor = document.getElementById('motoValeValor');
  const motoValeMotivo = document.getElementById('motoValeMotivo');

  const modalGerenciarMotos = document.getElementById('modalGerenciarMotos');
  const formAdicionarMoto = document.getElementById('formAdicionarMoto');
  const inputNovoMotoNome = document.getElementById('inputNovoMotoNome');
  const selectNovoMotoTipo = document.getElementById('selectNovoMotoTipo');
  const listaGerenciarMotos = document.getElementById('listaGerenciarMotos');

  const modalMotoZap = document.getElementById('modalMotoZap');
  const textoMotoZap = document.getElementById('textoMotoZap');
  const linkAbrirWhatsapp = document.getElementById('linkAbrirWhatsapp');

  const modalMotoPinConfig = document.getElementById('modalMotoPinConfig');
  const formConfigMotoPin = document.getElementById('formConfigMotoPin');
  const chkPinAtivoConfig = document.getElementById('chkPinAtivoConfig');
  const inputNovoPinConfig = document.getElementById('inputNovoPinConfig');

  // Eventos Gerais
  document.getElementById('btnImprimirMoto').addEventListener('click', () => window.print());

  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const alvo = document.getElementById(btn.dataset.closeModal);
      if (alvo) alvo.classList.add('hidden');
    });
  });

  [modalMotoDia, modalMotoVale, modalGerenciarMotos, modalMotoZap, modalMotoPinConfig].forEach((modal) => {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) modal.classList.add('hidden');
    });
  });

  // Desbloqueio por PIN
  formDesbloquearMoto.addEventListener('submit', (e) => {
    e.preventDefault();
    const digitado = inputMotoPin.value.trim();
    if (digitado === String(motoConfig.pin)) {
      motoDesbloqueadoSessao = true;
      if (chkLembrarDispositivoMoto.checked) {
        localStorage.setItem(STORAGE_KEY_MOTO_UNLOCK_PIN, String(motoConfig.pin));
      }
      inputMotoPin.value = '';
      renderizar();
      mostrarToast('🔓 Acesso liberado!');
    } else {
      mostrarToast('PIN incorreto. Tente novamente.', 'error');
      inputMotoPin.select();
    }
  });

  // Navegação Semanal (Quinta -> Quarta)
  document.getElementById('btnMotoSemanaAnt').addEventListener('click', () => {
    semanaMotoAtualId = adicionarDiasISO(semanaMotoAtualId, -7);
    renderizar();
  });

  document.getElementById('btnMotoSemanaProx').addEventListener('click', () => {
    semanaMotoAtualId = adicionarDiasISO(semanaMotoAtualId, 7);
    renderizar();
  });

  document.getElementById('btnMotoSemanaHoje').addEventListener('click', () => {
    semanaMotoAtualId = obterInicioSemanaQuintaISO(new Date());
    renderizar();
  });

  // Lançamento em Lote do Dia
  function preencherSelectDiasDaSemana(semana) {
    selectMotoDiaSemana.innerHTML = '';
    DIAS_SEMANA_MOTO.forEach((nomeDia, idx) => {
      const dataIso = adicionarDiasISO(semana.inicioISO, idx);
      const opt = document.createElement('option');
      opt.value = String(idx);
      opt.textContent = `${nomeDia}-feira (${formatarDiaMesCurto(dataIso)})${idx === 6 ? ' — Fechamento' : ''}`;
      selectMotoDiaSemana.appendChild(opt);
    });
  }

  function preencherInputsMotoDia() {
    const semana = obterSemanaMotoAtual();
    const diaIdx = parseInt(selectMotoDiaSemana.value, 10) || 0;
    const motos = motoboysVisiveisNaSemana(semana);

    inputsMotoDiaContainer.innerHTML = '';
    motos.forEach((m) => {
      const valorAtual = (semana.dias[m.id] && semana.dias[m.id][diaIdx]) || 0;
      const row = document.createElement('div');
      row.className = 'moto-dia-row';
      row.innerHTML = `
        <div>
          <strong>🛵 ${escaparHtml(m.nome)}</strong>
          <span class="text-muted small block">${escaparHtml(m.tipo || 'Fixo')}</span>
        </div>
        <div class="input-currency">
          <span class="currency-prefix">R$</span>
          <input type="text" inputmode="decimal" class="input-moto-dia-val" data-moto-id="${escaparHtml(m.id)}" value="${formatarNumeroInput(valorAtual)}" placeholder="0,00" autocomplete="off" />
        </div>
      `;
      inputsMotoDiaContainer.appendChild(row);
    });
  }

  document.getElementById('btnAbrirModalMotoDia').addEventListener('click', () => {
    const semana = obterSemanaMotoAtual();
    preencherSelectDiasDaSemana(semana);
    const hojeSemana = obterInicioSemanaQuintaISO(new Date());
    selectMotoDiaSemana.value = semana.id === hojeSemana ? String(indiceDiaNaSemanaQuinta(new Date())) : '0';
    preencherInputsMotoDia();
    modalMotoDia.classList.remove('hidden');
  });

  selectMotoDiaSemana.addEventListener('change', preencherInputsMotoDia);

  formModalMotoDia.addEventListener('submit', async (e) => {
    e.preventDefault();
    const semana = obterSemanaMotoAtual();
    const diaIdx = parseInt(selectMotoDiaSemana.value, 10) || 0;

    inputsMotoDiaContainer.querySelectorAll('.input-moto-dia-val').forEach((inp) => {
      const mId = inp.dataset.motoId;
      if (!semana.dias[mId]) semana.dias[mId] = [0, 0, 0, 0, 0, 0, 0];
      semana.dias[mId][diaIdx] = parseMoeda(inp.value);
    });

    await salvarSemanaMotoNoBanco(semana);
    modalMotoDia.classList.add('hidden');
    mostrarToast(`✅ Diárias de ${DIAS_SEMANA_MOTO[diaIdx]} salvas e sincronizadas!`);
  });

  // Lançar Vale / Desconto
  function abrirModalMotoVale() {
    const semana = obterSemanaMotoAtual();
    const motos = motoboysVisiveisNaSemana(semana);
    motoValeSelect.innerHTML = motos
      .map((m) => `<option value="${escaparHtml(m.id)}">${escaparHtml(m.nome)}</option>`)
      .join('');
    motoValeDia.value = DIAS_SEMANA_MOTO[indiceDiaNaSemanaQuinta(new Date())] || 'Quarta';
    motoValeValor.value = '';
    motoValeMotivo.value = '';
    modalMotoVale.classList.remove('hidden');
  }

  document.getElementById('btnAbrirModalMotoVale').addEventListener('click', abrirModalMotoVale);
  document.getElementById('btnNovoValeSec').addEventListener('click', abrirModalMotoVale);

  formModalMotoVale.addEventListener('submit', async (e) => {
    e.preventDefault();
    const motoId = motoValeSelect.value;
    const valor = parseMoeda(motoValeValor.value);
    if (!motoId || valor <= 0) {
      mostrarToast('Informe o motoboy e o valor do desconto.', 'error');
      return;
    }

    const semana = obterSemanaMotoAtual();
    semana.vales.push({
      id: `vale-${Date.now()}`,
      motoId,
      dia: motoValeDia.value,
      valor,
      motivo: motoValeMotivo.value.trim() || 'Vale / Adiantamento'
    });

    await salvarSemanaMotoNoBanco(semana);
    modalMotoVale.classList.add('hidden');
    mostrarToast('➖ Vale/Desconto registrado na semana!');
  });

  // Gerenciar Motoboys
  function renderizarListaGerenciarMotos() {
    listaGerenciarMotos.innerHTML = '';
    motoConfig.motoboys.forEach((m) => {
      const ativo = m.ativo !== false;
      const item = document.createElement('div');
      item.className = 'moto-manage-item';
      item.innerHTML = `
        <div>
          <strong>🛵 ${escaparHtml(m.nome)}</strong>
          <span class="text-muted small"> · ${escaparHtml(m.tipo || 'Fixo')}${ativo ? '' : ' (Inativo)'}</span>
        </div>
        <button type="button" class="btn btn-sm ${ativo ? 'btn-danger-outline' : 'btn-primary'}" data-toggle-moto="${escaparHtml(m.id)}">
          ${ativo ? 'Desativar' : 'Reativar'}
        </button>
      `;
      item.querySelector('[data-toggle-moto]').addEventListener('click', async () => {
        m.ativo = !ativo;
        await salvarMotoConfigNoBanco();
        renderizarListaGerenciarMotos();
        mostrarToast(m.ativo ? `${m.nome} reativado na grade.` : `${m.nome} ocultado das próximas semanas.`);
      });
      listaGerenciarMotos.appendChild(item);
    });
  }

  document.getElementById('btnAbrirModalNovoMoto').addEventListener('click', () => {
    inputNovoMotoNome.value = '';
    selectNovoMotoTipo.value = 'Fixo';
    renderizarListaGerenciarMotos();
    modalGerenciarMotos.classList.remove('hidden');
  });

  formAdicionarMoto.addEventListener('submit', async (e) => {
    e.preventDefault();
    const nome = inputNovoMotoNome.value.trim();
    const tipo = selectNovoMotoTipo.value;
    if (!nome) {
      mostrarToast('Digite o nome do motoboy.', 'error');
      return;
    }

    const existe = motoConfig.motoboys.find((m) => m.nome.toLowerCase() === nome.toLowerCase());
    if (existe) {
      if (existe.ativo === false) {
        existe.ativo = true;
        existe.tipo = tipo;
        await salvarMotoConfigNoBanco();
        renderizarListaGerenciarMotos();
        inputNovoMotoNome.value = '';
        mostrarToast(`🛵 ${existe.nome} reativado!`);
        return;
      }
      mostrarToast(`"${nome}" já está cadastrado.`, 'error');
      return;
    }

    const id = `moto_${Date.now()}`;
    motoConfig.motoboys.push({ id, nome, tipo, ativo: true });
    const semana = obterSemanaMotoAtual();
    semana.dias[id] = [0, 0, 0, 0, 0, 0, 0];
    semana.saldoAnterior[id] = 0;
    semana.status[id] = 'aberto';

    await salvarMotoConfigNoBanco();
    await salvarSemanaMotoNoBanco(semana);
    inputNovoMotoNome.value = '';
    renderizarListaGerenciarMotos();
    mostrarToast(`🛵 ${nome} adicionado à grade!`);
  });

  // Configurar PIN
  document.getElementById('btnAbrirModalMotoPin').addEventListener('click', () => {
    chkPinAtivoConfig.checked = Boolean(motoConfig.pinAtivo);
    inputNovoPinConfig.value = String(motoConfig.pin || '1234');
    modalMotoPinConfig.classList.remove('hidden');
  });

  formConfigMotoPin.addEventListener('submit', async (e) => {
    e.preventDefault();
    const ativo = chkPinAtivoConfig.checked;
    const novoPin = inputNovoPinConfig.value.trim();
    if (ativo && novoPin.length < 4) {
      mostrarToast('Informe um PIN com pelo menos 4 dígitos.', 'error');
      return;
    }

    motoConfig.pinAtivo = ativo;
    if (novoPin) motoConfig.pin = novoPin;
    motoDesbloqueadoSessao = true;
    if (localStorage.getItem(STORAGE_KEY_MOTO_UNLOCK_PIN)) {
      localStorage.setItem(STORAGE_KEY_MOTO_UNLOCK_PIN, String(motoConfig.pin));
    }

    await salvarMotoConfigNoBanco();
    modalMotoPinConfig.classList.add('hidden');
    mostrarToast(ativo ? '🔑 Proteção por PIN ativada!' : '🔓 Proteção por PIN desativada.');
  });

  document.getElementById('btnTrancarAgora').addEventListener('click', async () => {
    if (!motoConfig.pinAtivo) {
      motoConfig.pinAtivo = true;
      await salvarMotoConfigNoBanco();
    }
    motoDesbloqueadoSessao = false;
    localStorage.removeItem(STORAGE_KEY_MOTO_UNLOCK_PIN);
    modalMotoPinConfig.classList.add('hidden');
    renderizar();
    mostrarToast('🔒 App de Motoboys trancado.');
  });

  // Recibo WhatsApp
  function abrirReciboWhatsappMoto(motoId) {
    const semana = obterSemanaMotoAtual();
    const moto = motoConfig.motoboys.find((m) => m.id === motoId);
    if (!moto) return;
    const res = calcularResumoMotoSemana(semana, motoId);

    const linhasDias = DIAS_SEMANA_MOTO.map((dia, idx) => {
      const dataIso = adicionarDiasISO(semana.inicioISO, idx);
      const val = (semana.dias[motoId] && semana.dias[motoId][idx]) || 0;
      return `• ${dia} (${formatarDiaMesCurto(dataIso)}): ${val > 0 ? formatarMoeda(val) : 'Folga'}`;
    }).join('\n');

    const valesMoto = semana.vales.filter((v) => v.motoId === motoId);
    const blocoVales = valesMoto.length > 0
      ? `\n\n➖ *Vales / Descontos:*\n` + valesMoto.map((v) => `• ${v.dia} (${v.motivo}): -${formatarMoeda(v.valor)}`).join('\n')
      : '';

    const blocoAnterior = res.anterior > 0
      ? `\n📌 *Saldo Semana Anterior:* +${formatarMoeda(res.anterior)}`
      : '';

    const texto =
`🛵 *O SABOR DA PICANHA — FECHAMENTO ${moto.nome.toUpperCase()}*
📅 Semana: Qui ${formatarDiaMesCurto(semana.inicioISO)} a Qua ${formatarDiaMesCurto(semana.fimISO)}

${linhasDias}

💰 *Total das Diárias:* ${formatarMoeda(res.bruto)}${blocoAnterior}${blocoVales}

✅ *TOTAL LÍQUIDO A RECEBER: ${formatarMoeda(res.liquido)}*`;

    textoMotoZap.textContent = texto;
    linkAbrirWhatsapp.href = `https://wa.me/?text=${encodeURIComponent(texto)}`;
    modalMotoZap.classList.remove('hidden');
  }

  document.getElementById('btnCopiarMotoZap').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(textoMotoZap.textContent);
      mostrarToast('📋 Resumo copiado para colar no WhatsApp!');
    } catch {
      mostrarToast('Use o botão Abrir WhatsApp ou selecione o texto.');
    }
  });

  // Fechamento (Pagar / Acumular)
  async function alterarStatusMotoSemana(motoId, novoStatus) {
    const semana = obterSemanaMotoAtual();
    const moto = motoConfig.motoboys.find((m) => m.id === motoId);
    const res = calcularResumoMotoSemana(semana, motoId);
    const proxSemanaId = adicionarDiasISO(semana.inicioISO, 7);

    if (novoStatus === 'pago') {
      const atual = semana.status[motoId] || 'aberto';
      semana.status[motoId] = atual === 'pago' ? 'aberto' : 'pago';
      await salvarSemanaMotoNoBanco(semana);
      mostrarToast(
        semana.status[motoId] === 'pago'
          ? `✅ ${moto?.nome || 'Motoboy'} marcado como PAGO (${formatarMoeda(res.liquido)})!`
          : `↩️ Fechamento de ${moto?.nome || 'Motoboy'} reaberto.`
      );
      return;
    }

    if (novoStatus === 'acumulado') {
      const ok = window.confirm(
        `Não pagar ${moto?.nome || 'este motoboy'} nesta quarta e acumular o saldo de ${formatarMoeda(res.liquido)} para a próxima semana (Qui ${formatarDiaMesCurto(proxSemanaId)})?`
      );
      if (!ok) return;

      semana.status[motoId] = 'acumulado';
      await salvarSemanaMotoNoBanco(semana);

      const proxSemana = motoSemanasMap[proxSemanaId]
        ? normalizarSemanaMoto(motoSemanasMap[proxSemanaId], proxSemanaId)
        : criarSemanaMotoVazia(proxSemanaId);
      proxSemana.saldoAnterior[motoId] = res.liquido;
      await salvarSemanaMotoNoBanco(proxSemana);

      mostrarToast(`⏭️ Saldo de ${formatarMoeda(res.liquido)} transferido para a próxima semana!`);
    }
  }

  async function editarCelulaMoto(motoId, diaIdx) {
    const semana = obterSemanaMotoAtual();
    const moto = motoConfig.motoboys.find((m) => m.id === motoId);
    const dataIso = adicionarDiasISO(semana.inicioISO, diaIdx);
    const atual = (semana.dias[motoId] && semana.dias[motoId][diaIdx]) || 0;
    const resposta = window.prompt(
      `Valor da diária de ${moto?.nome || 'Motoboy'} na ${DIAS_SEMANA_MOTO[diaIdx]}-feira (${formatarDiaMesCurto(dataIso)}).\nDigite 0 para Folga:`,
      atual > 0 ? String(atual).replace('.', ',') : ''
    );
    if (resposta === null) return;
    if (!semana.dias[motoId]) semana.dias[motoId] = [0, 0, 0, 0, 0, 0, 0];
    semana.dias[motoId][diaIdx] = parseMoeda(resposta);
    await salvarSemanaMotoNoBanco(semana);
    mostrarToast(`Diária de ${moto?.nome} atualizada!`);
  }

  function renderizar() {
    if (!semanaMotoAtualId) {
      semanaMotoAtualId = obterInicioSemanaQuintaISO(new Date());
    }

    const desbloqueado = motoEstaDesbloqueado();
    motoPinLockCard.classList.toggle('hidden', desbloqueado);
    motoUnlockedContent.classList.toggle('hidden', !desbloqueado);
    if (!desbloqueado) return;

    const semana = obterSemanaMotoAtual();
    const motos = motoboysVisiveisNaSemana(semana);
    const ehSemanaAtual = semana.id === obterInicioSemanaQuintaISO(new Date());
    const labelText = `Qui ${formatarDiaMesCurto(semana.inicioISO)} → Qua ${formatarDiaMesCurto(semana.fimISO)}${ehSemanaAtual ? ' (Atual)' : ''}`;

    document.getElementById('labelMotoSemana').textContent = labelText;
    document.getElementById('printMotoSemanaLabel').textContent = `Semana: ${labelText}`;

    // 1. Cards por Motoboy
    const cardsContainer = document.getElementById('motoCardsResumo');
    cardsContainer.innerHTML = '';
    let totalAbertoGeral = 0;

    motos.forEach((m) => {
      const res = calcularResumoMotoSemana(semana, m.id);
      if (res.status === 'aberto') totalAbertoGeral = round2(totalAbertoGeral + res.liquido);

      const pillHtml = res.status === 'pago'
        ? '<span class="moto-pill moto-pill-pago">✅ Pago</span>'
        : res.status === 'acumulado'
          ? '<span class="moto-pill moto-pill-acumulado">⏭️ Acumulado p/ Próx.</span>'
          : '<span class="moto-pill moto-pill-aberto">⏳ Fecha Quarta</span>';

      const card = document.createElement('div');
      card.className = 'moto-card';
      card.innerHTML = `
        <div>
          <div class="moto-card-head">
            <div>
              <span class="moto-card-title">🛵 ${escaparHtml(m.nome)}</span>
              <span class="text-muted small">(${escaparHtml(m.tipo || 'Fixo')})</span>
            </div>
            ${pillHtml}
          </div>
          <div class="moto-card-lines" style="margin-top: 12px;">
            <div class="moto-line">
              <span class="text-muted">Diárias (${res.diasTrabalhados} ${res.diasTrabalhados === 1 ? 'dia' : 'dias'}):</span>
              <strong>${formatarMoeda(res.bruto)}</strong>
            </div>
            ${res.anterior > 0 ? `
            <div class="moto-line" style="color: #0369a1;">
              <span>+ Saldo semana anterior:</span>
              <strong>+${formatarMoeda(res.anterior)}</strong>
            </div>` : ''}
            ${res.vales > 0 ? `
            <div class="moto-line" style="color: #7e22ce;">
              <span>− Vales / Descontos:</span>
              <strong>-${formatarMoeda(res.vales)}</strong>
            </div>` : ''}
            <div class="moto-line moto-line-total">
              <span>Líquido (Quarta):</span>
              <strong class="${res.liquido < 0 ? 'text-negative' : ''}">${formatarMoeda(res.liquido)}</strong>
            </div>
          </div>
        </div>
        <div class="moto-card-actions no-print">
          <button type="button" class="btn btn-sm btn-primary btn-moto-pagar" data-moto="${escaparHtml(m.id)}">
            ${res.status === 'pago' ? '↩️ Reabrir' : '✅ Pagar'}
          </button>
          <button type="button" class="btn btn-sm btn-outline btn-moto-acumular" data-moto="${escaparHtml(m.id)}" title="Não pagar agora e somar na próxima semana">
            ⏭️ Acumular
          </button>
          <button type="button" class="btn btn-sm btn-outline btn-moto-zap" data-moto="${escaparHtml(m.id)}" title="Enviar recibo no WhatsApp">
            📲 Zap
          </button>
        </div>
      `;

      card.querySelector('.btn-moto-pagar').addEventListener('click', () => alterarStatusMotoSemana(m.id, 'pago'));
      card.querySelector('.btn-moto-acumular').addEventListener('click', () => alterarStatusMotoSemana(m.id, 'acumulado'));
      card.querySelector('.btn-moto-zap').addEventListener('click', () => abrirReciboWhatsappMoto(m.id));
      cardsContainer.appendChild(card);
    });

    document.getElementById('motoTotalGeralSemana').textContent = `A Pagar na Quarta: ${formatarMoeda(totalAbertoGeral)}`;

    // 2. Grade Semanal (Quinta a Quarta)
    const thead = document.getElementById('theadMotoGrade');
    thead.innerHTML = `
      <tr>
        <th>Dia da Semana</th>
        ${motos.map((m) => `<th class="text-right">🛵 ${escaparHtml(m.nome)}</th>`).join('')}
      </tr>
    `;

    const tbody = document.getElementById('tbodyMotoGrade');
    tbody.innerHTML = '';

    const temSaldoAnterior = motos.some((m) => (semana.saldoAnterior[m.id] || 0) > 0);
    if (temSaldoAnterior) {
      const trAnt = document.createElement('tr');
      trAnt.className = 'moto-row-anterior';
      trAnt.innerHTML = `
        <td>📌 Saldo Semana Anterior (Não pago)</td>
        ${motos.map((m) => {
          const ant = semana.saldoAnterior[m.id] || 0;
          return `<td class="text-right">${ant > 0 ? `+${formatarMoeda(ant)}` : '—'}</td>`;
        }).join('')}
      `;
      tbody.appendChild(trAnt);
    }

    DIAS_SEMANA_MOTO.forEach((diaNome, idx) => {
      const dataIso = adicionarDiasISO(semana.inicioISO, idx);
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>
          <strong>${diaNome}</strong>
          <span class="text-muted small">(${formatarDiaMesCurto(dataIso)})</span>
          ${idx === 6 ? '<span class="moto-pill moto-pill-pago" style="margin-left: 6px;">Quarta</span>' : ''}
        </td>
        ${motos.map((m) => {
          const val = (semana.dias[m.id] && semana.dias[m.id][idx]) || 0;
          return `
            <td class="text-right moto-cell-edit" data-moto="${escaparHtml(m.id)}" data-dia="${idx}" title="Clique para editar">
              ${val > 0 ? `<strong>${formatarMoeda(val)}</strong>` : '<span class="moto-folga">Folga</span>'}
            </td>
          `;
        }).join('')}
      `;
      tr.querySelectorAll('.moto-cell-edit').forEach((td) => {
        td.addEventListener('click', () => editarCelulaMoto(td.dataset.moto, parseInt(td.dataset.dia, 10)));
      });
      tbody.appendChild(tr);
    });

    const trVales = document.createElement('tr');
    trVales.className = 'moto-row-vales';
    trVales.innerHTML = `
      <td>➖ Vales / Descontos</td>
      ${motos.map((m) => {
        const res = calcularResumoMotoSemana(semana, m.id);
        return `<td class="text-right">${res.vales > 0 ? `-${formatarMoeda(res.vales)}` : formatarMoeda(0)}</td>`;
      }).join('')}
    `;
    tbody.appendChild(trVales);

    const tfoot = document.getElementById('tfootMotoGrade');
    tfoot.innerHTML = `
      <tr>
        <td>TOTAL LÍQUIDO (QUARTA)</td>
        ${motos.map((m) => {
          const res = calcularResumoMotoSemana(semana, m.id);
          return `<td class="text-right ${res.liquido < 0 ? 'text-negative' : ''}" style="color: var(--primary); font-size: 1rem;">${formatarMoeda(res.liquido)}</td>`;
        }).join('')}
      </tr>
    `;

    // 3. Lista de Vales / Descontos
    const listaValesEl = document.getElementById('listaMotoVales');
    listaValesEl.innerHTML = '';

    if (semana.vales.length === 0) {
      listaValesEl.innerHTML = `<p class="text-muted small">Nenhum vale ou desconto lançado nesta semana.</p>`;
    } else {
      semana.vales.forEach((v) => {
        const moto = motoConfig.motoboys.find((m) => m.id === v.motoId);
        const div = document.createElement('div');
        div.className = 'moto-vale-item';
        div.innerHTML = `
          <div>
            <strong>🛵 ${escaparHtml(moto ? moto.nome : 'Motoboy')}</strong>
            <span class="text-muted small"> · ${escaparHtml(v.dia)} · ${escaparHtml(v.motivo)}</span>
          </div>
          <div style="display:flex; align-items:center; gap:10px;">
            <strong style="color:#7e22ce;">− ${formatarMoeda(v.valor)}</strong>
            <button type="button" class="btn btn-sm btn-ghost btn-del-vale no-print" title="Remover desconto">🗑️</button>
          </div>
        `;
        div.querySelector('.btn-del-vale').addEventListener('click', async () => {
          if (!window.confirm(`Remover este desconto de ${formatarMoeda(v.valor)}?`)) return;
          semana.vales = semana.vales.filter((x) => x.id !== v.id);
          await salvarSemanaMotoNoBanco(semana);
          mostrarToast('Desconto removido.');
        });
        listaValesEl.appendChild(div);
      });
    }
  }

  function init() {
    carregarDadosLocais();
    semanaMotoAtualId = obterInicioSemanaQuintaISO(new Date());
    renderizar();
    iniciarSincronizacaoNuvem();

    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  init();
})();
