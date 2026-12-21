(() => {
  const STORAGE_KEY = 'vendas_restaurante_v1';
  const STORAGE_KEY_MOTO_CONFIG = 'motoboys_config_v1';
  const STORAGE_KEY_MOTO_SEMANAS = 'motoboys_semanas_v1';
  const STORAGE_KEY_MOTO_UNLOCK_PIN = 'motoboys_device_unlocked_pin_v1';

  const FIRESTORE_COLLECTION = 'vendas_diarias';
  const FIRESTORE_MOTO_CONFIG_COLLECTION = 'motoboys_config';
  const FIRESTORE_MOTO_SEMANAS_COLLECTION = 'motoboys_semanas';

  const DIAS_SEMANA_MOTO = ['Quinta', 'Sexta', 'Sábado', 'Domingo', 'Segunda', 'Terça', 'Quarta'];

  const DEFAULT_MOTO_CONFIG = {
    motoboys: [
      { id: 'fabinho', nome: 'Fabinho', tipo: 'Fixo', ativo: true },
      { id: 'maca', nome: 'Maca', tipo: 'Fixo', ativo: true },
      { id: 'big', nome: 'Big', tipo: 'Fixo', ativo: true }
    ],
    pin: '1234',
    pinAtivo: true
  };

  // Configuração do seu projeto Firebase já existente (daily-shops-restaurant)
  const FIREBASE_CONFIG = {
    apiKey: 'AIzaSyDyASg7Uco8QXz2xX1iSQLpvHemHUhkJDU',
    authDomain: 'daily-shops-restaurant.firebaseapp.com',
    projectId: 'daily-shops-restaurant',
    storageBucket: 'daily-shops-restaurant.firebasestorage.app',
    messagingSenderId: '543308589335',
    appId: '1:543308589335:web:3114393ee5bb396986af52',
    measurementId: 'G-1W0PTXL8GT'
  };

  const MESES_NOMES = [
    'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
    'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
  ];

  const currencyFormatter = new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL'
  });

  // Estado da aplicação
  let vendas = [];
  let anoSelecionadoMensal = new Date().getFullYear();
  let dbFirestore = null;
  let cloudAtiva = false;

  // Estado da aba Motoboys
  let motoConfig = JSON.parse(JSON.stringify(DEFAULT_MOTO_CONFIG));
  let motoSemanasMap = {};
  let semanaMotoAtualId = '';
  let motoDesbloqueadoSessao = false;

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

  // Retorna a quinta-feira (ISO) da semana (Quinta -> Quarta) correspondente a uma data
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
    const idsPresentes = new Set();
    const lista = [];
    motoConfig.motoboys.forEach((m) => {
      const temMovimento =
        (semana.dias[m.id] && semana.dias[m.id].some((v) => v > 0)) ||
        (semana.saldoAnterior[m.id] || 0) > 0 ||
        semana.vales.some((v) => v.motoId === m.id);
      if (m.ativo !== false || temMovimento) {
        lista.push(m);
        idsPresentes.add(m.id);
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

  // Utilitários numéricos e de data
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

  function hojeISO() {
    const d = new Date();
    const ano = d.getFullYear();
    const mes = String(d.getMonth() + 1).padStart(2, '0');
    const dia = String(d.getDate()).padStart(2, '0');
    return `${ano}-${mes}-${dia}`;
  }

  function mesAtualISO() {
    return hojeISO().slice(0, 7);
  }

  function formatarDataBR(isoDate) {
    if (!isoDate || !isoDate.includes('-')) return isoDate || '';
    const [ano, mes, dia] = isoDate.split('-');
    return `${dia}/${mes}/${ano}`;
  }

  function obterDiaSemanaCurto(isoDate) {
    if (!isoDate) return '';
    const [ano, mes, dia] = isoDate.split('-').map(Number);
    const d = new Date(ano, mes - 1, dia);
    const dias = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
    return dias[d.getDay()] || '';
  }

  function calcularTotaisRegistro(item) {
    const cartao = round2(item.cartao || 0);
    const mesa = round2(item.mesa || 0);
    const ifood = round2(item.ifood || 0);
    const dinheiro = round2(item.dinheiro || 0);
    const saida = round2(item.saida || 0);
    const totalBruto = round2(cartao + mesa + ifood + dinheiro);
    const totalLiquido = round2(totalBruto - saida);
    return { cartao, mesa, ifood, dinheiro, saida, totalBruto, totalLiquido };
  }

  function normalizarRegistro(item) {
    const totais = calcularTotaisRegistro(item);
    return {
      id: String(item.id || `${item.data}-${Date.now()}`),
      data: String(item.data).slice(0, 10),
      ...totais,
      observacao: item.observacao ? String(item.observacao).trim() : '',
      atualizadoEm: item.atualizadoEm || new Date().toISOString()
    };
  }

  function atualizarBadgeNuvem(status, texto) {
    const badge = document.getElementById('syncStatusBadge');
    if (!badge) return;
    badge.className = `sync-badge sync-${status}`;
    badge.textContent = texto;
  }

  // Persistência LocalStorage (Cache rápido e backup local)
  function carregarDadosLocais() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        vendas = [];
      } else {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          vendas = parsed
            .filter((item) => item && typeof item.data === 'string')
            .map(normalizarRegistro);
          ordenarVendas();
        }
      }

      const rawMotoCfg = localStorage.getItem(STORAGE_KEY_MOTO_CONFIG);
      if (rawMotoCfg) {
        const parsedCfg = JSON.parse(rawMotoCfg);
        if (parsedCfg && Array.isArray(parsedCfg.motoboys) && parsedCfg.motoboys.length > 0) {
          motoConfig = {
            motoboys: parsedCfg.motoboys,
            pin: String(parsedCfg.pin || '1234'),
            pinAtivo: parsedCfg.pinAtivo !== false
          };
        }
      }

      const rawMotoSem = localStorage.getItem(STORAGE_KEY_MOTO_SEMANAS);
      if (rawMotoSem) {
        const parsedSem = JSON.parse(rawMotoSem);
        if (parsedSem && typeof parsedSem === 'object') {
          motoSemanasMap = {};
          Object.keys(parsedSem).forEach((k) => {
            motoSemanasMap[k] = normalizarSemanaMoto(parsedSem[k], k);
          });
        }
      }
    } catch (err) {
      console.error('Erro ao ler dados do LocalStorage:', err);
      vendas = [];
    }
  }

  function salvarDadosLocais() {
    ordenarVendas();
    localStorage.setItem(STORAGE_KEY, JSON.stringify(vendas));
    localStorage.setItem(STORAGE_KEY_MOTO_CONFIG, JSON.stringify(motoConfig));
    localStorage.setItem(STORAGE_KEY_MOTO_SEMANAS, JSON.stringify(motoSemanasMap));
  }

  function ordenarVendas() {
    vendas.sort((a, b) => b.data.localeCompare(a.data));
  }

  // Integração Firebase Cloud Firestore em Tempo Real
  function iniciarSincronizacaoNuvem() {
    if (typeof window.firebase === 'undefined') {
      atualizarBadgeNuvem('offline', '🟡 Modo Local (Offline)');
      return;
    }

    try {
      if (!firebase.apps.length) {
        firebase.initializeApp(FIREBASE_CONFIG);
      }
      dbFirestore = firebase.firestore();

      // Habilita cache offline do Firestore para múltiplos dispositivos
      dbFirestore.enablePersistence({ synchronizeTabs: true }).catch(() => {});

      // Escuta em tempo real qualquer mudança feita em qualquer celular/PC
      dbFirestore.collection(FIRESTORE_COLLECTION).onSnapshot(
        async (snapshot) => {
          cloudAtiva = true;
          atualizarBadgeNuvem('online', '🟢 Nuvem Sincronizada');

          const registrosNuvem = [];
          const idsNuvem = new Set();

          snapshot.forEach((doc) => {
            const dataDoc = doc.data();
            if (dataDoc && typeof dataDoc.data === 'string') {
              const reg = normalizarRegistro({ ...dataDoc, id: doc.id });
              registrosNuvem.push(reg);
              idsNuvem.add(reg.id);
            }
          });

          // Se havia registros salvos localmente antes de conectar na nuvem, sobe para o banco
          const locaisNaoSincronizados = vendas.filter((localItem) => !idsNuvem.has(localItem.id));
          if (locaisNaoSincronizados.length > 0 && snapshot.metadata.fromCache === false) {
            for (const itemLocal of locaisNaoSincronizados) {
              try {
                await dbFirestore.collection(FIRESTORE_COLLECTION).doc(itemLocal.id).set(itemLocal);
                registrosNuvem.push(itemLocal);
              } catch (e) {
                console.warn('Falha ao subir item local para nuvem:', e);
              }
            }
          }

          vendas = registrosNuvem;
          salvarDadosLocais();
          renderizarTudo();
        },
        (error) => {
          console.warn('Aviso Firestore (usando armazenamento local):', error);
          cloudAtiva = false;
          atualizarBadgeNuvem('offline', '🟡 Modo Local (Verifique Regras Firestore)');
        }
      );

      // Escuta em tempo real a configuração da aba Motoboys (lista de fixos + PIN)
      dbFirestore.collection(FIRESTORE_MOTO_CONFIG_COLLECTION).doc('default').onSnapshot(
        async (docSnap) => {
          if (docSnap.exists) {
            const data = docSnap.data();
            if (data && Array.isArray(data.motoboys) && data.motoboys.length > 0) {
              motoConfig = {
                motoboys: data.motoboys,
                pin: String(data.pin || '1234'),
                pinAtivo: data.pinAtivo !== false
              };
              salvarDadosLocais();
              renderizarAbaMotoboys();
            }
          } else if (docSnap.metadata && docSnap.metadata.fromCache === false) {
            await salvarMotoConfigNoBanco();
          }
        },
        (err) => console.warn('Aviso Firestore motoboys_config:', err)
      );

      // Escuta em tempo real todas as semanas dos motoboys
      dbFirestore.collection(FIRESTORE_MOTO_SEMANAS_COLLECTION).onSnapshot(
        (snapshot) => {
          snapshot.forEach((doc) => {
            motoSemanasMap[doc.id] = normalizarSemanaMoto(doc.data(), doc.id);
          });
          salvarDadosLocais();
          renderizarAbaMotoboys();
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
    renderizarAbaMotoboys();

    if (dbFirestore) {
      try {
        await dbFirestore
          .collection(FIRESTORE_MOTO_CONFIG_COLLECTION)
          .doc('default')
          .set(payload);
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
    renderizarAbaMotoboys();

    if (dbFirestore) {
      try {
        await dbFirestore
          .collection(FIRESTORE_MOTO_SEMANAS_COLLECTION)
          .doc(normalizada.id)
          .set(normalizada);
      } catch (err) {
        console.error('Erro ao salvar semana motoboys na nuvem:', err);
        mostrarToast('Salvo no aparelho (sincronizará quando conectar).', 'error');
      }
    }
  }

  async function salvarRegistroNoBanco(registro) {
    const regNormalizado = normalizarRegistro({
      ...registro,
      atualizadoEm: new Date().toISOString()
    });

    const idx = vendas.findIndex((v) => v.id === regNormalizado.id);
    if (idx !== -1) {
      vendas[idx] = regNormalizado;
    } else {
      vendas.push(regNormalizado);
    }
    salvarDadosLocais();
    renderizarTudo();

    if (dbFirestore) {
      try {
        await dbFirestore
          .collection(FIRESTORE_COLLECTION)
          .doc(regNormalizado.id)
          .set(regNormalizado);
      } catch (err) {
        console.error('Erro ao salvar na nuvem:', err);
        mostrarToast('Salvo no aparelho (sincronizará quando conectar).', 'error');
      }
    }
  }

  async function removerRegistroDoBanco(id) {
    vendas = vendas.filter((v) => v.id !== id);
    salvarDadosLocais();
    renderizarTudo();

    if (dbFirestore) {
      try {
        await dbFirestore.collection(FIRESTORE_COLLECTION).doc(id).delete();
      } catch (err) {
        console.error('Erro ao excluir na nuvem:', err);
      }
    }
  }

  // Notificação Toast
  function mostrarToast(mensagem, tipo = 'success') {
    const container = document.getElementById('toastContainer');
    if (!container) return;
    const toast = document.createElement('div');
    toast.className = `toast ${tipo}`;
    toast.textContent = mensagem;
    container.appendChild(toast);
    setTimeout(() => {
      toast.remove();
    }, 3200);
  }

  // Elementos DOM principais
  const tabButtons = document.querySelectorAll('.tab-btn');
  const tabPanels = document.querySelectorAll('.tab-panel');

  const inputData = document.getElementById('inputData');
  const editingId = document.getElementById('editingId');
  const inputCartao = document.getElementById('inputCartao');
  const inputMesa = document.getElementById('inputMesa');
  const inputIfood = document.getElementById('inputIfood');
  const inputDinheiro = document.getElementById('inputDinheiro');
  const inputSaida = document.getElementById('inputSaida');
  const inputObservacao = document.getElementById('inputObservacao');

  const previewBruto = document.getElementById('previewBruto');
  const previewSaida = document.getElementById('previewSaida');
  const previewLiquido = document.getElementById('previewLiquido');

  const avisoDataExistente = document.getElementById('avisoDataExistente');
  const btnCarregarDataExistente = document.getElementById('btnCarregarDataExistente');
  const btnCancelarEdicao = document.getElementById('btnCancelarEdicao');
  const btnLimparCampos = document.getElementById('btnLimparCampos');
  const btnSalvarVenda = document.getElementById('btnSalvarVenda');
  const formVendaDiaria = document.getElementById('formVendaDiaria');

  // Navegação por Abas
  function ativarAba(tabId) {
    tabButtons.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tabId);
    });
    tabPanels.forEach((panel) => {
      panel.classList.toggle('active', panel.id === tabId);
    });
    renderizarTudo();
  }

  tabButtons.forEach((btn) => {
    btn.addEventListener('click', () => ativarAba(btn.dataset.tab));
  });

  document.getElementById('btnIrParaMesAtual').addEventListener('click', () => {
    anoSelecionadoMensal = new Date().getFullYear();
    ativarAba('tab-mensal');
  });

  document.getElementById('btnVerTodoHistorico').addEventListener('click', () => {
    ativarAba('tab-historico');
  });

  // Cálculo em tempo real no formulário principal
  function atualizarPreviewFormulario() {
    const cartao = parseMoeda(inputCartao.value);
    const mesa = parseMoeda(inputMesa.value);
    const ifood = parseMoeda(inputIfood.value);
    const dinheiro = parseMoeda(inputDinheiro.value);
    const saida = parseMoeda(inputSaida.value);

    const bruto = round2(cartao + mesa + ifood + dinheiro);
    const liquido = round2(bruto - saida);

    previewBruto.textContent = formatarMoeda(bruto);
    previewSaida.textContent = `- ${formatarMoeda(saida)}`;
    previewLiquido.textContent = formatarMoeda(liquido);
    previewLiquido.classList.toggle('negative', liquido < 0);
  }

  [inputCartao, inputMesa, inputIfood, inputDinheiro, inputSaida].forEach((input) => {
    input.addEventListener('input', atualizarPreviewFormulario);
  });

  // Verificar se a data escolhida já possui lançamento
  function verificarDataExistente() {
    const dataEscolhida = inputData.value;
    const idEmEdicao = editingId.value;
    const existente = vendas.find((v) => v.data === dataEscolhida && v.id !== idEmEdicao);

    if (existente) {
      avisoDataExistente.classList.remove('hidden');
      btnCarregarDataExistente.onclick = () => carregarParaEdicaoNoFormulario(existente);
    } else {
      avisoDataExistente.classList.add('hidden');
    }
  }

  inputData.addEventListener('change', verificarDataExistente);

  function carregarParaEdicaoNoFormulario(registro) {
    editingId.value = registro.id;
    inputData.value = registro.data;
    inputCartao.value = formatarNumeroInput(registro.cartao);
    inputMesa.value = formatarNumeroInput(registro.mesa);
    inputIfood.value = formatarNumeroInput(registro.ifood);
    inputDinheiro.value = formatarNumeroInput(registro.dinheiro);
    inputSaida.value = formatarNumeroInput(registro.saida);
    inputObservacao.value = registro.observacao || '';

    btnSalvarVenda.innerHTML = '💾 Atualizar Fechamento do Dia';
    btnCancelarEdicao.classList.remove('hidden');
    avisoDataExistente.classList.add('hidden');
    atualizarPreviewFormulario();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function limparFormulario(manterData = true) {
    editingId.value = '';
    if (!manterData || !inputData.value) {
      inputData.value = hojeISO();
    }
    inputCartao.value = '';
    inputMesa.value = '';
    inputIfood.value = '';
    inputDinheiro.value = '';
    inputSaida.value = '';
    inputObservacao.value = '';

    btnSalvarVenda.innerHTML = '✅ Salvar Fechamento do Dia';
    btnCancelarEdicao.classList.add('hidden');
    atualizarPreviewFormulario();
    verificarDataExistente();
  }

  btnLimparCampos.addEventListener('click', () => limparFormulario(true));
  btnCancelarEdicao.addEventListener('click', () => limparFormulario(false));

  // Salvar lançamento diário
  formVendaDiaria.addEventListener('submit', async (e) => {
    e.preventDefault();

    const data = inputData.value;
    if (!data) {
      mostrarToast('Selecione a data do fechamento.', 'error');
      inputData.focus();
      return;
    }

    const cartao = parseMoeda(inputCartao.value);
    const mesa = parseMoeda(inputMesa.value);
    const ifood = parseMoeda(inputIfood.value);
    const dinheiro = parseMoeda(inputDinheiro.value);
    const saida = parseMoeda(inputSaida.value);
    const observacao = inputObservacao.value.trim();

    if (cartao === 0 && mesa === 0 && ifood === 0 && dinheiro === 0 && saida === 0) {
      mostrarToast('Informe pelo menos um valor para salvar o dia.', 'error');
      inputCartao.focus();
      return;
    }

    const idAtual = editingId.value;
    const existenteMesmaData = vendas.find((v) => v.data === data && v.id !== idAtual);

    if (existenteMesmaData && !idAtual) {
      const desejaSomar = window.confirm(
        `Já existe um fechamento salvo no dia ${formatarDataBR(data)}.\n\n` +
        `Clique em "OK" para SOMAR estes valores ao fechamento daquele dia, ou em "Cancelar" se preferir editar manualmente.`
      );
      if (!desejaSomar) {
        carregarParaEdicaoNoFormulario(existenteMesmaData);
        return;
      }

      const novaObs = observacao
        ? (existenteMesmaData.observacao ? `${existenteMesmaData.observacao} | ${observacao}` : observacao)
        : existenteMesmaData.observacao;

      await salvarRegistroNoBanco({
        id: existenteMesmaData.id,
        data: existenteMesmaData.data,
        cartao: existenteMesmaData.cartao + cartao,
        mesa: existenteMesmaData.mesa + mesa,
        ifood: existenteMesmaData.ifood + ifood,
        dinheiro: existenteMesmaData.dinheiro + dinheiro,
        saida: existenteMesmaData.saida + saida,
        observacao: novaObs
      });

      limparFormulario(true);
      mostrarToast(`Valores somados ao dia ${formatarDataBR(data)}!`);
      return;
    }

    const novoOuEditadoId = idAtual || `venda-${data}`;
    await salvarRegistroNoBanco({
      id: novoOuEditadoId,
      data,
      cartao,
      mesa,
      ifood,
      dinheiro,
      saida,
      observacao
    });

    limparFormulario(false);
    mostrarToast(
      idAtual
        ? `Fechamento de ${formatarDataBR(data)} atualizado em todos os aparelhos!`
        : `Fechamento de ${formatarDataBR(data)} salvo e sincronizado!`
    );
  });

  // Renderização: Resumo Lateral do Mês Atual + Últimos Lançamentos
  function renderizarAbaLancamento() {
    const mesIso = mesAtualISO();
    const [anoAtual, mesAtualNum] = mesIso.split('-').map(Number);
    const nomeMesAtual = `${MESES_NOMES[mesAtualNum - 1]} / ${anoAtual}`;
    document.getElementById('labelMesAtualResumo').textContent = nomeMesAtual;

    const vendasMesAtual = vendas.filter((v) => v.data.startsWith(mesIso));
    const brutoMes = vendasMesAtual.reduce((acc, v) => acc + v.totalBruto, 0);
    const saidaMes = vendasMesAtual.reduce((acc, v) => acc + v.saida, 0);
    const liquidoMes = vendasMesAtual.reduce((acc, v) => acc + v.totalLiquido, 0);

    document.getElementById('resumoMesAtualBruto').textContent = formatarMoeda(brutoMes);
    document.getElementById('resumoMesAtualSaida').textContent = formatarMoeda(saidaMes);
    const elLiquidoMes = document.getElementById('resumoMesAtualLiquido');
    elLiquidoMes.textContent = formatarMoeda(liquidoMes);
    elLiquidoMes.classList.toggle('text-negative', liquidoMes < 0);

    const qtdDias = vendasMesAtual.length;
    document.getElementById('resumoMesAtualDias').textContent =
      qtdDias === 1 ? '1 dia lançado neste mês' : `${qtdDias} dias lançados neste mês`;

    // Últimos 7 lançamentos
    const containerRecentes = document.getElementById('listaUltimosLancamentos');
    containerRecentes.innerHTML = '';

    if (vendas.length === 0) {
      containerRecentes.innerHTML = `
        <p class="text-muted">Nenhum fechamento registrado ainda. Preencha os dados ao lado e clique em Salvar.</p>
      `;
      return;
    }

    vendas.slice(0, 7).forEach((item) => {
      const div = document.createElement('div');
      div.className = 'recent-item';
      div.title = 'Clique para editar ou ver detalhes';
      div.innerHTML = `
        <div>
          <div class="recent-date">${formatarDataBR(item.data)} <span class="text-muted small">(${obterDiaSemanaCurto(item.data)})</span></div>
          <div class="recent-breakdown">
            Cartão: ${formatarMoeda(item.cartao)} · Mesa: ${formatarMoeda(item.mesa)} · iFood: ${formatarMoeda(item.ifood)} · Din: ${formatarMoeda(item.dinheiro)}
          </div>
        </div>
        <div class="recent-values">
          <span class="recent-liquido ${item.totalLiquido < 0 ? 'text-negative' : ''}">${formatarMoeda(item.totalLiquido)}</span>
          <span class="recent-bruto">Bruto: ${formatarMoeda(item.totalBruto)}${item.saida > 0 ? ` | Saída: -${formatarMoeda(item.saida)}` : ''}</span>
        </div>
      `;
      div.addEventListener('click', () => abrirModalEdicao(item.id));
      containerRecentes.appendChild(div);
    });
  }

  // ABA 2: Faturamento Mês a Mês
  const selectAnoMensal = document.getElementById('selectAnoMensal');
  const chkApenasMesesComMovimento = document.getElementById('chkApenasMesesComMovimento');

  function atualizarOpcoesAno() {
    const anoCorrente = new Date().getFullYear();
    const anosSet = new Set([anoCorrente, anoCorrente - 1, anoSelecionadoMensal]);
    vendas.forEach((v) => {
      const a = parseInt(v.data.slice(0, 4), 10);
      if (Number.isFinite(a)) anosSet.add(a);
    });

    const anosOrdenados = Array.from(anosSet).sort((a, b) => b - a);
    selectAnoMensal.innerHTML = '';
    anosOrdenados.forEach((ano) => {
      const opt = document.createElement('option');
      opt.value = String(ano);
      opt.textContent = String(ano);
      if (ano === anoSelecionadoMensal) opt.selected = true;
      selectAnoMensal.appendChild(opt);
    });
  }

  selectAnoMensal.addEventListener('change', () => {
    anoSelecionadoMensal = parseInt(selectAnoMensal.value, 10);
    renderizarAbaMensal();
  });

  document.getElementById('btnAnoAnterior').addEventListener('click', () => {
    anoSelecionadoMensal -= 1;
    atualizarOpcoesAno();
    renderizarAbaMensal();
  });

  document.getElementById('btnAnoProximo').addEventListener('click', () => {
    anoSelecionadoMensal += 1;
    atualizarOpcoesAno();
    renderizarAbaMensal();
  });

  chkApenasMesesComMovimento.addEventListener('change', renderizarAbaMensal);

  function renderizarAbaMensal() {
    atualizarOpcoesAno();
    document.getElementById('labelAnoTabela').textContent = String(anoSelecionadoMensal);

    const prefixoAno = `${anoSelecionadoMensal}-`;
    const vendasDoAno = vendas.filter((v) => v.data.startsWith(prefixoAno));

    const dadosMeses = Array.from({ length: 12 }, (_, idx) => {
      const mesNumero = idx + 1;
      const mesIso = `${anoSelecionadoMensal}-${String(mesNumero).padStart(2, '0')}`;
      const registros = vendasDoAno.filter((v) => v.data.startsWith(mesIso));

      return {
        mesNumero,
        mesIso,
        nome: MESES_NOMES[idx],
        dias: registros.length,
        cartao: round2(registros.reduce((acc, v) => acc + v.cartao, 0)),
        mesa: round2(registros.reduce((acc, v) => acc + v.mesa, 0)),
        ifood: round2(registros.reduce((acc, v) => acc + v.ifood, 0)),
        dinheiro: round2(registros.reduce((acc, v) => acc + v.dinheiro, 0)),
        totalBruto: round2(registros.reduce((acc, v) => acc + v.totalBruto, 0)),
        saida: round2(registros.reduce((acc, v) => acc + v.saida, 0)),
        totalLiquido: round2(registros.reduce((acc, v) => acc + v.totalLiquido, 0))
      };
    });

    const anualBruto = round2(dadosMeses.reduce((a, m) => a + m.totalBruto, 0));
    const anualSaida = round2(dadosMeses.reduce((a, m) => a + m.saida, 0));
    const anualLiquido = round2(dadosMeses.reduce((a, m) => a + m.totalLiquido, 0));
    const anualDias = dadosMeses.reduce((a, m) => a + m.dias, 0);

    const mesesComMovimento = dadosMeses.filter((m) => m.dias > 0);
    const mediaMensalLiquida = mesesComMovimento.length > 0
      ? round2(anualLiquido / mesesComMovimento.length)
      : 0;

    let melhorMes = null;
    mesesComMovimento.forEach((m) => {
      if (!melhorMes || m.totalLiquido > melhorMes.totalLiquido) {
        melhorMes = m;
      }
    });

    document.getElementById('anualTotalBruto').textContent = formatarMoeda(anualBruto);
    document.getElementById('anualTotalDias').textContent = `${anualDias} dias registrados em ${anoSelecionadoMensal}`;
    document.getElementById('anualTotalSaida').textContent = formatarMoeda(anualSaida);
    const elAnualLiquido = document.getElementById('anualTotalLiquido');
    elAnualLiquido.textContent = formatarMoeda(anualLiquido);
    elAnualLiquido.classList.toggle('text-negative', anualLiquido < 0);
    document.getElementById('anualMediaMensal').textContent = `Média mensal: ${formatarMoeda(mediaMensalLiquida)}`;

    if (melhorMes) {
      document.getElementById('anualMelhorMes').textContent = melhorMes.nome;
      document.getElementById('anualMelhorMesValor').textContent =
        `Líquido: ${formatarMoeda(melhorMes.totalLiquido)} (Bruto: ${formatarMoeda(melhorMes.totalBruto)})`;
    } else {
      document.getElementById('anualMelhorMes').textContent = '—';
      document.getElementById('anualMelhorMesValor').textContent = 'Sem lançamentos no ano';
    }

    const maiorLiquidoMes = Math.max(...dadosMeses.map((m) => Math.max(0, m.totalLiquido)), 1);
    const apenasComMovimento = chkApenasMesesComMovimento.checked;
    const listaExibida = apenasComMovimento ? mesesComMovimento : dadosMeses;

    const tbody = document.getElementById('tbodyMensal');
    tbody.innerHTML = '';

    if (listaExibida.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="10" class="text-center text-muted" style="padding: 24px;">
            Nenhum lançamento encontrado para o ano de ${anoSelecionadoMensal}.
          </td>
        </tr>
      `;
    } else {
      listaExibida.forEach((m) => {
        const tr = document.createElement('tr');
        if (m.dias === 0) tr.className = 'row-empty-month';
        const pctBarra = m.totalLiquido > 0 ? Math.min(100, Math.round((m.totalLiquido / maiorLiquidoMes) * 100)) : 0;

        tr.innerHTML = `
          <td>
            <div class="month-cell">
              <span class="month-name">${m.nome}</span>
              <div class="month-bar-track">
                <div class="month-bar-fill" style="width: ${pctBarra}%"></div>
              </div>
            </div>
          </td>
          <td class="text-center">${m.dias}</td>
          <td class="text-right">${formatarMoeda(m.cartao)}</td>
          <td class="text-right">${formatarMoeda(m.mesa)}</td>
          <td class="text-right">${formatarMoeda(m.ifood)}</td>
          <td class="text-right">${formatarMoeda(m.dinheiro)}</td>
          <td class="text-right"><strong>${formatarMoeda(m.totalBruto)}</strong></td>
          <td class="text-right text-saida">${m.saida > 0 ? `-${formatarMoeda(m.saida)}` : formatarMoeda(0)}</td>
          <td class="text-right"><strong class="${m.totalLiquido < 0 ? 'text-negative' : ''}">${formatarMoeda(m.totalLiquido)}</strong></td>
          <td class="text-center no-print">
            <button type="button" class="btn btn-sm btn-ghost btn-ver-mes" data-mes="${m.mesIso}">
              🔍 Ver dias
            </button>
          </td>
        `;
        tbody.appendChild(tr);
      });
    }

    tbody.querySelectorAll('.btn-ver-mes').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mesIso = btn.dataset.mes;
        filtroTipoPeriodo.value = 'mes';
        filtroMesAno.value = mesIso;
        atualizarVisibilidadeFiltros();
        ativarAba('tab-historico');
      });
    });

    const tfoot = document.getElementById('tfootMensal');
    const somaCartao = round2(dadosMeses.reduce((a, m) => a + m.cartao, 0));
    const somaMesa = round2(dadosMeses.reduce((a, m) => a + m.mesa, 0));
    const somaIfood = round2(dadosMeses.reduce((a, m) => a + m.ifood, 0));
    const somaDinheiro = round2(dadosMeses.reduce((a, m) => a + m.dinheiro, 0));

    tfoot.innerHTML = `
      <tr>
        <td>TOTAL ${anoSelecionadoMensal}</td>
        <td class="text-center">${anualDias}</td>
        <td class="text-right">${formatarMoeda(somaCartao)}</td>
        <td class="text-right">${formatarMoeda(somaMesa)}</td>
        <td class="text-right">${formatarMoeda(somaIfood)}</td>
        <td class="text-right">${formatarMoeda(somaDinheiro)}</td>
        <td class="text-right text-bruto">${formatarMoeda(anualBruto)}</td>
        <td class="text-right text-saida">-${formatarMoeda(anualSaida)}</td>
        <td class="text-right ${anualLiquido < 0 ? 'text-negative' : ''}">${formatarMoeda(anualLiquido)}</td>
        <td class="no-print"></td>
      </tr>
    `;
  }

  // ABA 3: Histórico & Relatórios
  const filtroTipoPeriodo = document.getElementById('filtroTipoPeriodo');
  const filtroMesAno = document.getElementById('filtroMesAno');
  const filtroDataInicio = document.getElementById('filtroDataInicio');
  const filtroDataFim = document.getElementById('filtroDataFim');
  const filtroBusca = document.getElementById('filtroBusca');
  const boxFiltroMes = document.getElementById('boxFiltroMes');
  const boxFiltroIntervalo = document.getElementById('boxFiltroIntervalo');

  function atualizarVisibilidadeFiltros() {
    const tipo = filtroTipoPeriodo.value;
    boxFiltroMes.classList.toggle('hidden', tipo !== 'mes');
    boxFiltroIntervalo.classList.toggle('hidden', tipo !== 'intervalo');
  }

  [filtroTipoPeriodo, filtroMesAno, filtroDataInicio, filtroDataFim, filtroBusca].forEach((el) => {
    el.addEventListener('input', () => {
      atualizarVisibilidadeFiltros();
      renderizarAbaHistorico();
    });
    el.addEventListener('change', () => {
      atualizarVisibilidadeFiltros();
      renderizarAbaHistorico();
    });
  });

  document.getElementById('btnImprimirRelatorio').addEventListener('click', () => {
    window.print();
  });

  function obterVendasFiltradasHistorico() {
    const tipo = filtroTipoPeriodo.value;
    const termo = filtroBusca.value.trim().toLowerCase();

    return vendas.filter((item) => {
      if (tipo === 'mes' && filtroMesAno.value) {
        if (!item.data.startsWith(filtroMesAno.value)) return false;
      } else if (tipo === 'intervalo') {
        if (filtroDataInicio.value && item.data < filtroDataInicio.value) return false;
        if (filtroDataFim.value && item.data > filtroDataFim.value) return false;
      }

      if (termo) {
        const dataBR = formatarDataBR(item.data).toLowerCase();
        const obs = (item.observacao || '').toLowerCase();
        if (!dataBR.includes(termo) && !obs.includes(termo) && !item.data.includes(termo)) {
          return false;
        }
      }

      return true;
    });
  }

  function renderizarAbaHistorico() {
    const lista = obterVendasFiltradasHistorico();

    const somaCartao = round2(lista.reduce((a, v) => a + v.cartao, 0));
    const somaMesa = round2(lista.reduce((a, v) => a + v.mesa, 0));
    const somaIfood = round2(lista.reduce((a, v) => a + v.ifood, 0));
    const somaDinheiro = round2(lista.reduce((a, v) => a + v.dinheiro, 0));
    const somaBruto = round2(lista.reduce((a, v) => a + v.totalBruto, 0));
    const somaSaida = round2(lista.reduce((a, v) => a + v.saida, 0));
    const somaLiquido = round2(lista.reduce((a, v) => a + v.totalLiquido, 0));

    const qtd = lista.length;
    const mediaLiquidaDia = qtd > 0 ? round2(somaLiquido / qtd) : 0;
    const pctSaidaSobreBruto = somaBruto > 0 ? ((somaSaida / somaBruto) * 100).toFixed(1) : '0.0';

    document.getElementById('relTotalBruto').textContent = formatarMoeda(somaBruto);
    document.getElementById('relQtdDias').textContent = `${qtd} ${qtd === 1 ? 'dia lançado' : 'dias lançados'}`;
    document.getElementById('relTotalSaida').textContent = formatarMoeda(somaSaida);
    document.getElementById('relPercentualSaida').textContent = `${pctSaidaSobreBruto}% sobre o bruto`;

    const elRelLiquido = document.getElementById('relTotalLiquido');
    elRelLiquido.textContent = formatarMoeda(somaLiquido);
    elRelLiquido.classList.toggle('text-negative', somaLiquido < 0);
    document.getElementById('relMediaDiaria').textContent = `Média líquida/dia: ${formatarMoeda(mediaLiquidaDia)}`;

    const categorias = [
      { nome: 'Cartão', valor: somaCartao, cor: 'var(--color-cartao)' },
      { nome: 'Mesa', valor: somaMesa, cor: 'var(--color-mesa)' },
      { nome: 'iFood', valor: somaIfood, cor: 'var(--color-ifood)' },
      { nome: 'Dinheiro', valor: somaDinheiro, cor: 'var(--color-dinheiro)' }
    ];

    const containerBarras = document.getElementById('relBarrasCategorias');
    containerBarras.innerHTML = '';

    categorias.forEach((cat) => {
      const pct = somaBruto > 0 ? (cat.valor / somaBruto) * 100 : 0;
      const box = document.createElement('div');
      box.className = 'cat-box';
      box.innerHTML = `
        <div class="cat-box-header">
          <span>${cat.nome}</span>
          <span>${pct.toFixed(1)}%</span>
        </div>
        <div class="cat-box-value">${formatarMoeda(cat.valor)}</div>
        <div class="cat-progress">
          <div class="cat-progress-fill" style="width: ${Math.min(100, pct)}%; background: ${cat.cor};"></div>
        </div>
      `;
      containerBarras.appendChild(box);
    });

    let descPeriodo = 'Exibindo todo o histórico';
    if (filtroTipoPeriodo.value === 'mes' && filtroMesAno.value) {
      const [a, m] = filtroMesAno.value.split('-').map(Number);
      descPeriodo = `Período: ${MESES_NOMES[m - 1]} de ${a}`;
    } else if (filtroTipoPeriodo.value === 'intervalo') {
      const ini = filtroDataInicio.value ? formatarDataBR(filtroDataInicio.value) : 'Início';
      const fim = filtroDataFim.value ? formatarDataBR(filtroDataFim.value) : 'Hoje';
      descPeriodo = `Período: ${ini} até ${fim}`;
    }
    document.getElementById('subtituloListaHistorico').textContent = descPeriodo;
    document.getElementById('printPeriodoLabel').textContent = descPeriodo;

    const tbody = document.getElementById('tbodyHistorico');
    tbody.innerHTML = '';

    if (lista.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="10" class="text-center text-muted" style="padding: 24px;">
            Nenhum lançamento encontrado para este filtro.
          </td>
        </tr>
      `;
    } else {
      lista.forEach((item) => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
          <td>
            <strong>${formatarDataBR(item.data)}</strong>
            <span class="text-muted small">(${obterDiaSemanaCurto(item.data)})</span>
          </td>
          <td class="text-right">${formatarMoeda(item.cartao)}</td>
          <td class="text-right">${formatarMoeda(item.mesa)}</td>
          <td class="text-right">${formatarMoeda(item.ifood)}</td>
          <td class="text-right">${formatarMoeda(item.dinheiro)}</td>
          <td class="text-right"><strong>${formatarMoeda(item.totalBruto)}</strong></td>
          <td class="text-right text-saida">${item.saida > 0 ? `-${formatarMoeda(item.saida)}` : formatarMoeda(0)}</td>
          <td class="text-right"><strong class="${item.totalLiquido < 0 ? 'text-negative' : ''}">${formatarMoeda(item.totalLiquido)}</strong></td>
          <td class="obs-cell" title="${(item.observacao || '').replace(/"/g, '&quot;')}">${item.observacao || '—'}</td>
          <td class="text-center no-print">
            <button type="button" class="btn btn-sm btn-ghost btn-edit-row" data-id="${item.id}" title="Editar">✏️</button>
            <button type="button" class="btn btn-sm btn-ghost btn-del-row" data-id="${item.id}" title="Excluir">🗑️</button>
          </td>
        `;
        tbody.appendChild(tr);
      });
    }

    tbody.querySelectorAll('.btn-edit-row').forEach((btn) => {
      btn.addEventListener('click', () => abrirModalEdicao(btn.dataset.id));
    });

    tbody.querySelectorAll('.btn-del-row').forEach((btn) => {
      btn.addEventListener('click', () => confirmarExclusao(btn.dataset.id));
    });

    const tfoot = document.getElementById('tfootHistorico');
    tfoot.innerHTML = `
      <tr>
        <td>TOTAL (${qtd} ${qtd === 1 ? 'dia' : 'dias'})</td>
        <td class="text-right">${formatarMoeda(somaCartao)}</td>
        <td class="text-right">${formatarMoeda(somaMesa)}</td>
        <td class="text-right">${formatarMoeda(somaIfood)}</td>
        <td class="text-right">${formatarMoeda(somaDinheiro)}</td>
        <td class="text-right text-bruto">${formatarMoeda(somaBruto)}</td>
        <td class="text-right text-saida">-${formatarMoeda(somaSaida)}</td>
        <td class="text-right ${somaLiquido < 0 ? 'text-negative' : ''}">${formatarMoeda(somaLiquido)}</td>
        <td colspan="2"></td>
      </tr>
    `;
  }

  // Modal de Edição
  const modalEdicao = document.getElementById('modalEdicao');
  const formModalEdicao = document.getElementById('formModalEdicao');
  const modalEditId = document.getElementById('modalEditId');
  const modalEditData = document.getElementById('modalEditData');
  const modalEditCartao = document.getElementById('modalEditCartao');
  const modalEditMesa = document.getElementById('modalEditMesa');
  const modalEditIfood = document.getElementById('modalEditIfood');
  const modalEditDinheiro = document.getElementById('modalEditDinheiro');
  const modalEditSaida = document.getElementById('modalEditSaida');
  const modalEditObs = document.getElementById('modalEditObs');
  const modalPreviewBruto = document.getElementById('modalPreviewBruto');
  const modalPreviewLiquido = document.getElementById('modalPreviewLiquido');

  function atualizarPreviewModal() {
    const bruto = round2(
      parseMoeda(modalEditCartao.value) +
      parseMoeda(modalEditMesa.value) +
      parseMoeda(modalEditIfood.value) +
      parseMoeda(modalEditDinheiro.value)
    );
    const saida = parseMoeda(modalEditSaida.value);
    const liquido = round2(bruto - saida);
    modalPreviewBruto.textContent = formatarMoeda(bruto);
    modalPreviewLiquido.textContent = formatarMoeda(liquido);
  }

  [modalEditCartao, modalEditMesa, modalEditIfood, modalEditDinheiro, modalEditSaida].forEach((el) => {
    el.addEventListener('input', atualizarPreviewModal);
  });

  function abrirModalEdicao(id) {
    const item = vendas.find((v) => v.id === id);
    if (!item) return;

    modalEditId.value = item.id;
    modalEditData.value = item.data;
    modalEditCartao.value = formatarNumeroInput(item.cartao);
    modalEditMesa.value = formatarNumeroInput(item.mesa);
    modalEditIfood.value = formatarNumeroInput(item.ifood);
    modalEditDinheiro.value = formatarNumeroInput(item.dinheiro);
    modalEditSaida.value = formatarNumeroInput(item.saida);
    modalEditObs.value = item.observacao || '';

    atualizarPreviewModal();
    modalEdicao.classList.remove('hidden');
  }

  function fecharModalEdicao() {
    modalEdicao.classList.add('hidden');
  }

  document.getElementById('btnFecharModalEdicao').addEventListener('click', fecharModalEdicao);
  document.getElementById('btnCancelarModalEdicao').addEventListener('click', fecharModalEdicao);

  formModalEdicao.addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = modalEditId.value;
    const itemExistente = vendas.find((v) => v.id === id);
    if (!itemExistente) return;

    await salvarRegistroNoBanco({
      id,
      data: modalEditData.value,
      cartao: parseMoeda(modalEditCartao.value),
      mesa: parseMoeda(modalEditMesa.value),
      ifood: parseMoeda(modalEditIfood.value),
      dinheiro: parseMoeda(modalEditDinheiro.value),
      saida: parseMoeda(modalEditSaida.value),
      observacao: modalEditObs.value.trim()
    });

    fecharModalEdicao();
    mostrarToast('Lançamento atualizado em todos os aparelhos!');
  });

  document.getElementById('btnExcluirDoModal').addEventListener('click', async () => {
    const id = modalEditId.value;
    const excluiu = await confirmarExclusao(id);
    if (excluiu) {
      fecharModalEdicao();
    }
  });

  async function confirmarExclusao(id) {
    const item = vendas.find((v) => v.id === id);
    if (!item) return false;

    const ok = window.confirm(
      `Tem certeza que deseja excluir o fechamento do dia ${formatarDataBR(item.data)} (${formatarMoeda(item.totalLiquido)})?`
    );
    if (!ok) return false;

    await removerRegistroDoBanco(id);
    mostrarToast('Lançamento excluído.');
    return true;
  }

  // Exportação CSV e Backup JSON
  function exportarCSV() {
    if (vendas.length === 0) {
      mostrarToast('Não há lançamentos para exportar.', 'error');
      return;
    }

    const cabecalho = [
      'Data',
      'Cartao (R$)',
      'Mesa (R$)',
      'iFood (R$)',
      'Dinheiro (R$)',
      'Total Bruto (R$)',
      'Saida (R$)',
      'Total Liquido (R$)',
      'Observacao'
    ];

    const linhas = vendas.map((v) => [
      formatarDataBR(v.data),
      v.cartao.toFixed(2).replace('.', ','),
      v.mesa.toFixed(2).replace('.', ','),
      v.ifood.toFixed(2).replace('.', ','),
      v.dinheiro.toFixed(2).replace('.', ','),
      v.totalBruto.toFixed(2).replace('.', ','),
      v.saida.toFixed(2).replace('.', ','),
      v.totalLiquido.toFixed(2).replace('.', ','),
      `"${(v.observacao || '').replace(/"/g, '""')}"`
    ]);

    const csvContent = '\uFEFF' + [cabecalho.join(';'), ...linhas.map((l) => l.join(';'))].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vendas-restaurante-${hojeISO()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    mostrarToast('Planilha CSV exportada!');
  }

  function exportarBackupJSON() {
    const payload = {
      app: 'caixa-diario-restaurante',
      versao: 2,
      exportadoEm: new Date().toISOString(),
      registros: vendas,
      motoboysConfig: motoConfig,
      motoboysSemanas: motoSemanasMap
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `backup-vendas-restaurante-${hojeISO()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    mostrarToast('Backup JSON baixado com sucesso!');
  }

  // Modal Backup
  const modalBackup = document.getElementById('modalBackup');
  document.getElementById('btnBackupModal').addEventListener('click', () => {
    modalBackup.classList.remove('hidden');
  });
  document.getElementById('btnFecharModalBackup').addEventListener('click', () => {
    modalBackup.classList.add('hidden');
  });
  document.getElementById('btnExportCSV').addEventListener('click', exportarCSV);
  document.getElementById('btnDownloadBackupCsv').addEventListener('click', exportarCSV);
  document.getElementById('btnDownloadBackupJson').addEventListener('click', exportarBackupJSON);

  document.getElementById('inputFileBackup').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        const listaImportada = Array.isArray(parsed) ? parsed : parsed.registros;
        if (!Array.isArray(listaImportada)) {
          throw new Error('Formato inválido');
        }

        const registrosValidos = listaImportada
          .filter((item) => item && typeof item.data === 'string')
          .map(normalizarRegistro);

        for (const reg of registrosValidos) {
          await salvarRegistroNoBanco(reg);
        }

        if (parsed && parsed.motoboysConfig && Array.isArray(parsed.motoboysConfig.motoboys)) {
          motoConfig = parsed.motoboysConfig;
          await salvarMotoConfigNoBanco();
        }
        if (parsed && parsed.motoboysSemanas && typeof parsed.motoboysSemanas === 'object') {
          for (const key of Object.keys(parsed.motoboysSemanas)) {
            await salvarSemanaMotoNoBanco(normalizarSemanaMoto(parsed.motoboysSemanas[key], key));
          }
        }

        modalBackup.classList.add('hidden');
        mostrarToast(`${registrosValidos.length} registros restaurados e sincronizados!`);
      } catch (err) {
        mostrarToast('Arquivo de backup inválido.', 'error');
      } finally {
        e.target.value = '';
      }
    };
    reader.readAsText(file);
  });

  // ==========================================
  // ABA 3: MOTOBOYS (PRIVADA — QUINTA A QUARTA)
  // ==========================================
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

  // Fechar modais novos
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const alvo = document.getElementById(btn.dataset.closeModal);
      if (alvo) alvo.classList.add('hidden');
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
      renderizarAbaMotoboys();
      mostrarToast('🔓 Aba Motoboys desbloqueada!');
    } else {
      mostrarToast('PIN incorreto. Tente novamente.', 'error');
      inputMotoPin.select();
    }
  });

  // Navegação entre semanas (Quinta -> Quarta)
  document.getElementById('btnMotoSemanaAnt').addEventListener('click', () => {
    semanaMotoAtualId = adicionarDiasISO(semanaMotoAtualId, -7);
    renderizarAbaMotoboys();
  });

  document.getElementById('btnMotoSemanaProx').addEventListener('click', () => {
    semanaMotoAtualId = adicionarDiasISO(semanaMotoAtualId, 7);
    renderizarAbaMotoboys();
  });

  document.getElementById('btnMotoSemanaHoje').addEventListener('click', () => {
    semanaMotoAtualId = obterInicioSemanaQuintaISO(new Date());
    renderizarAbaMotoboys();
  });

  // Abrir Modal: Lançar Diárias do Dia (todos de uma vez)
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

  // Abrir Modal: Lançar Vale / Desconto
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

  // Abrir Modal: Gerenciar / Adicionar Motoboys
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

  // Abrir Modal: Configurar PIN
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
    mostrarToast(ativo ? '🔑 PIN atualizado com sucesso!' : '🔓 Proteção por PIN desativada.');
  });

  document.getElementById('btnTrancarAgora').addEventListener('click', () => {
    motoDesbloqueadoSessao = false;
    localStorage.removeItem(STORAGE_KEY_MOTO_UNLOCK_PIN);
    modalMotoPinConfig.classList.add('hidden');
    renderizarAbaMotoboys();
    mostrarToast('🔒 Aba Motoboys trancada neste aparelho.');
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
`🛵 *FECHAMENTO SEMANAL — ${moto.nome.toUpperCase()}*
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

  // Ações de Fechamento (Pagar / Acumular para Próxima Semana)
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

  // Renderização completa da Aba Motoboys
  function renderizarAbaMotoboys() {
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

    document.getElementById('labelMotoSemana').textContent =
      `Qui ${formatarDiaMesCurto(semana.inicioISO)} → Qua ${formatarDiaMesCurto(semana.fimISO)}${ehSemanaAtual ? ' (Atual)' : ''}`;

    // 1. Cards de Resumo por Motoboy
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

  [modalEdicao, modalBackup, modalMotoDia, modalMotoVale, modalGerenciarMotos, modalMotoZap, modalMotoPinConfig].forEach((modal) => {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) modal.classList.add('hidden');
    });
  });

  function renderizarTudo() {
    verificarDataExistente();
    renderizarAbaLancamento();
    renderizarAbaMensal();
    renderizarAbaMotoboys();
    renderizarAbaHistorico();
  }

  // Inicialização
  function init() {
    carregarDadosLocais();
    semanaMotoAtualId = obterInicioSemanaQuintaISO(new Date());
    inputData.value = hojeISO();
    filtroMesAno.value = mesAtualISO();
    atualizarVisibilidadeFiltros();
    atualizarPreviewFormulario();
    renderizarTudo();
    iniciarSincronizacaoNuvem();

    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  init();
})();
