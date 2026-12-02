// FR - painel do chefe: FRs da equipe (hoje e em aberto), preparar FR para um funcionário,
// passar, cancelar, corrigir, imprimir as FRs do dia e dar baixa nas FRs feitas no papel.
// O chefe também dirige: "Meu dia" (dia.js) e "Equipe" (aqui) se alternam no topo do início.

(function (global) {
  const F = global.FR;
  const L = global.FrLista;
  const Db = global.FrDb;
  const { $, $$, escapar } = F;

  let equipe = [];
  let frs = [];
  let carregado = false;
  let pararEquipe = null, pararPainel = null;
  let tentouRegistrar = false;
  let anteriores = null; // { lista, ultimo, fim } quando o chefe abre "Dias anteriores"
  const fechando = new Set();

  // Modo ADM: o ADM usa esta mesma tela, com a sessão dele e todas as permissões (ver adm.js)
  const modoAdm = () => !!F.estado.modoAdm;
  const eu = () => (modoAdm() ? { rgf: (F.perfil() || {}).rgf || 'ADM', nome: global.FrAdm.nome() } : F.perfil() || {});
  const quem = () => ({ rgf: eu().rgf, nome: eu().nome });
  const primeiroNome = n => (n || '').trim().split(/\s+/)[0] || '';
  const iniciais = n => (n || '').trim().split(/\s+/).filter(Boolean).map(p => p[0]).filter((c, i, a) => i === 0 || i === a.length - 1).join('').toUpperCase();
  const veiculo = id => (F.veiculos || []).find(v => v.id === id) || null;
  const funcionario = rgf => equipe.find(f => f.rgf === rgf) || null;
  // O chefe não usa o app para dirigir: a FR que ele prepara para si mesmo vai no papel
  const usaApp = f => !!(f && f.uid && f.aprovado && f.rgf !== (F.perfil() || {}).rgf);
  const nomeVeiculo = x => [x.marca, x.modelo].filter(Boolean).join(' ') || 'Veículo';
  function saudacao() { const h = new Date().getHours(); return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite'; }

  function kmAgora(x) {
    const it = x.itinerario || [];
    for (let i = it.length - 1; i >= 0; i--) { if (it[i].chegada_km) return it[i].chegada_km; if (it[i].saida_km) return it[i].saida_km; }
    return x.partida_km || '';
  }
  function rodado(x) {
    const m = F.medidor(x);
    const a = m.ler(x.partida_km), b = m.ler(x.retorno_km || kmAgora(x));
    return a != null && b != null ? `${m.texto(b - a)} ${m.un}` : '';
  }

  // ---------- dados ao vivo ----------
  async function ligar() {
    if (pararPainel) return;
    if (!modoAdm()) {
      await F.chefePronto();
      if (!F.ehChefe() || pararPainel) return;
    }
    pararEquipe = Db.observarEquipe(l => { equipe = l; redesenhar(); }, semPermissao);
    pararPainel = Db.observarPainel(F.hoje(), (lista, cache) => {
      frs = lista.filter(f => f.status !== 'cancelada'); // cancelada não aparece (e é apagada)
      carregado = true;
      if (!cache) fecharAntigas();
      redesenhar();
    }, semPermissao);
    limpar();
  }
  function desligar() {
    if (pararEquipe) { pararEquipe(); pararEquipe = null; }
    if (pararPainel) { pararPainel(); pararPainel = null; }
  }
  // Entrar ou sair do modo ADM: os dados ao vivo passam a vir de outra sessão do Firebase
  function reiniciar() {
    desligar();
    equipe = []; frs = []; carregado = false; anteriores = null; filtro = 'todas'; tentouRegistrar = false;
  }
  // Celular ainda não registrado como chefe (ou o registro sumiu): registra de novo uma vez
  function semPermissao(e) {
    if (modoAdm() || e.code !== 'permission-denied' || tentouRegistrar) return;
    tentouRegistrar = true;
    desligar();
    F.registrarChefeDeNovo().then(() => { if (document.body.dataset.tela === 'equipe') ligar(); });
  }
  const dia = { hoje: F.hoje() };
  // Virou o dia com o app aberto: as consultas de "hoje" mudam
  setInterval(() => {
    if (dia.hoje !== F.hoje()) { dia.hoje = F.hoje(); desligar(); if (document.body.dataset.tela === 'equipe') ligar(); }
  }, 60000);

  // FR preparada de dia anterior que ninguém encerrou (papel não voltou): fecha sozinha
  function fecharAntigas() {
    const velhas = frs.filter(f => f.status === 'preparada' && f.data < F.hoje() && !fechando.has(f.id));
    if (!velhas.length) return;
    velhas.forEach(f => fechando.add(f.id));
    Db.fecharAntigas(velhas).catch(e => console.warn('[chefe] fechar antigas', e.code || e));
  }
  // Uma vez por dia: FRs encerradas/canceladas abertas há mais de 30 dias saem do banco
  function limpar() {
    if (F.ler('fr.limpeza.v2', '') === F.hoje()) return;
    F.gravar('fr.limpeza.v2', F.hoje());
    Db.limparAntigas().then(n => { if (n) console.info('[chefe] FRs antigas apagadas:', n); })
      .catch(e => console.warn('[chefe] limpeza', e.code || e));
  }

  function redesenhar() {
    const tela = document.body.dataset.tela;
    if (tela === 'equipe') desenhar(); // as folhas abertas ficam por cima e não mudam
    // No passo a passo só redesenha se a lista ainda estava carregando (não atrapalha a busca)
    if (tela === 'preparar' && passo === 1 && !$('#ppEquipe [data-func]')) desenharPasso();
  }

  // ---------- painel ----------
  function abrir() {
    ligar();
    F.mostrarTela('equipe');
    desenhar();
  }

  const emAberto = () => frs.filter(f => f.status === 'aberta' || f.status === 'preparada')
    .sort((a, b) => (a.status === b.status ? 0 : a.status === 'preparada' ? -1 : 1) || (a.partida_hora || '').localeCompare(b.partida_hora || ''));
  const finalizadasHoje = () => frs.filter(f => f.status === 'fechada' && f.data === F.hoje())
    .sort((a, b) => (b.retorno_hora || '').localeCompare(a.retorno_hora || ''));
  // O chefe só imprime/abre a FR encerrada ou a do papel; a que está em serviço no app é só do funcionário (e do ADM)
  // Vai no papel: quem não usa o app, quem prefere o papel ou a FR que o chefe mandou para o papel
  const vaiNoPapel = fu => !usaApp(fu) || !!(fu && fu.preferePapel);
  const doPapel = f => f.status === 'preparada' && (f.noPapel || !usaApp(funcionario(f.rgf)));
  const liberada = f => f.status === 'fechada' || doPapel(f);
  const doDia = () => frs.filter(f => f.data === F.hoje() && liberada(f));

  function situacao(f) {
    const m = F.medidor(f);
    if (f.status === 'aberta') {
      // Só a saída (horário e km): o andamento do dia fica com o funcionário e o ADM
      const k = m.ler(f.partida_km);
      return { classe: 'servico', status: 'Em serviço', detalhe: `Saída ${f.partida_hora || '--:--'}`, km: k != null ? `${m.grande(k)} ${m.un}` : '' };
    }
    const fu = funcionario(f.rgf);
    const v = veiculo(f.veiculoId);
    const k = m.ler(f.partida_km) != null ? m.ler(f.partida_km) : v && v.ultimoKm != null ? v.ultimoKm : null;
    const futura = f.data > F.hoje();
    const papel = doPapel(f);
    return {
      classe: papel ? 'papel' : 'aguardando',
      status: futura ? `Para ${F.dataCurta(f.data)}` : papel ? (f.passadaPapelEm ? 'Passada para o papel' : 'No papel') : `Aguardando ${primeiroNome(f.condutor)}`,
      detalhe: f.data < F.hoje() ? `De ${F.dataCurta(f.data)} · fecha sozinha` : m.ler(f.partida_km) != null ? 'Km de saída' : 'Último registro',
      km: k != null ? `${m.grande(k)} ${m.un}` : '',
    };
  }

  function seloImpressa(f) {
    return f.impressaEm ? '<span class="selo selo-ok">Impressa</span>' : '<span class="selo">Não impressa</span>';
  }

  function avisoSemDescricao(f) {
    const l = F.defeitosSemDescricao(f);
    return l.length ? `<p class="txt-aviso aviso-cartao">X sem descrição: ${escapar(l.join(', '))}. Confira com ${escapar(primeiroNome(f.condutor))}.</p>` : '';
  }

  // Avisos que só o ADM vê no cartão
  function avisosAdm(f) {
    if (!modoAdm() || f.status === 'cancelada') return '';
    const m = F.medidor(f);
    const av = [];
    // Saiu com km MENOR que o último registro: alguém errou (aviso). Km MAIOR é comum e já estava certo: só informa
    if (f.kmDivergente) av.push(F.kmRecuou(f)
      ? ['txt-aviso', `${m.Nome} de partida ${f.partida_km} menor que o último registro (${f.kmEsperado}). Confira.`]
      : ['dica', `Saiu com ${f.partida_km}; o último registro era ${f.kmEsperado}.`]);
    if ((f.defeitosAbertos || []).length) av.push(['txt-erro', `${f.defeitosAbertos.length} defeito(s): ${f.defeitosAbertos.map(d => d.nome).join(', ')}`]);
    if (f.status === 'aberta' && (f.compartilhadoCom || []).length) av.push(['dica', `Compartilhada com ${f.compartilhadoCom.map(c => c.nome).join(', ')}`]);
    return av.map(([cl, t]) => `<p class="${cl} aviso-cartao">${escapar(t)}</p>`).join('');
  }
  const comAlerta = f => f.status !== 'cancelada' && ((f.kmDivergente && F.kmRecuou(f)) || (f.defeitosAbertos || []).length);
  // Pedidos que esperam o ADM: cadastro novo e troca de RGF/celular
  const pedidosAdm = () => (modoAdm() ? equipe.filter(p => p.pedidoUid || (p.uid && p.aprovado === false)) : []);
  function bannerPedidos() {
    const ps = pedidosAdm();
    if (!ps.length) return '';
    const frase = p => `${primeiroNome(p.nome)} ${p.pedidoUid ? (p.pedidoMotivo === 'trocar_rgf' ? 'quer trocar o RGF' : 'pediu outro celular') : 'pediu acesso'}`;
    const resumo = ps.slice(0, 2).map(frase).join(' · ') + (ps.length > 2 ? ` · +${ps.length - 2}` : '');
    return `<button type="button" class="banner-pedidos" id="btnPedidos"><span><b>${ps.length === 1 ? '1 pedido esperando você' : ps.length + ' pedidos esperando você'}</b><small>${escapar(resumo)}</small></span><span class="banner-seta" aria-hidden="true">›</span></button>`;
  }

  // Cartões e papel ao lado: mesmas peças do ADM (frlista.js)
  function cartaoAberto(f) {
    const s = situacao(f);
    const minha = !!f.preparadaPor;
    const adm = modoAdm();
    const origem = minha ? `preparada por ${f.preparadaPor.rgf === eu().rgf ? 'você' : primeiroNome(f.preparadaPor.nome)}` : 'começou no app';
    // Na ordem de importância: o que não couber vai para o "⋯ Mais"
    const acoes = [];
    if (f.status === 'preparada') acoes.push(['papel', 'Recebi papel']);
    if (liberada(f)) acoes.push(['pdf', 'Ver PDF'], ['imprimir', 'Imprimir']);
    else if (adm) acoes.push(['pdf', 'Ver PDF']); // o ADM abre também a FR em serviço no app
    if (adm) acoes.push(['corrigir', 'Corrigir']);
    else if (minha && f.status === 'preparada') acoes.push(['editar', 'Editar']);
    if (minha || adm) acoes.push(['passar', 'Passar']);
    if (adm && f.status === 'aberta') acoes.push(['compartilhar', 'Compartilhar']);
    if (f.status === 'aberta') acoes.push(['encerrar', 'Encerrar por ele', '', 'mais'], ['paraPapel', 'Passar para o papel', '', 'mais']);
    if (minha || adm) acoes.push(['cancelar', 'Cancelar', 'perigo']);
    if (adm) acoes.push(['excluir', 'Excluir', 'perigo']);
    return L.cartao({ f, titulo: f.condutor || '', sub: `${nomeVeiculo(f)} · ${origem}`, status: s.status, classe: s.classe, detalhe: s.detalhe, km: s.km,
      selo: f.impressaEm ? '<span class="selo selo-ok">Impressa</span>' : '', acoes, aviso: avisosAdm(f) });
  }

  function cartaoFinal(f, comData) {
    const minha = !!f.preparadaPor;
    const r = rodado(f);
    const status = f.fechadaAuto ? 'Fechou sozinha' : f.recebidaPor ? 'Papel recebido'
      : f.encerradaPor ? `Encerrada${f.retorno_hora ? ' às ' + f.retorno_hora : ''} por ${primeiroNome(f.encerradaPor)}`
      : f.retorno_hora ? `Encerrada às ${f.retorno_hora}` : 'Encerrada';
    const adm = modoAdm();
    const acoes = [['pdf', 'Ver PDF'], ['imprimir', 'Imprimir'], adm ? ['corrigir', 'Corrigir'] : ['editar', 'Editar']];
    if ((minha || adm) && (f.fechadaAuto || f.recebidaPor)) acoes.push(['papel', 'Anotar km']);
    if (adm || usaApp(funcionario(f.rgf))) acoes.push(['liberar', 'Reabrir']);
    if (adm) acoes.push(['excluir', 'Excluir', 'perigo']);
    return L.cartao({ f, titulo: (comData ? F.dataCurta(f.data) + ' · ' : '') + (f.condutor || ''), sub: nomeVeiculo(f), status, classe: 'final',
      detalhe: [f.partida_hora && f.retorno_hora ? `${f.partida_hora} às ${f.retorno_hora}` : '', r ? `${r} rodados` : ''].filter(Boolean).join(' · '),
      km: '', selo: seloImpressa(f), acoes, aviso: avisoSemDescricao(f) + avisosAdm(f)
        + (f.paradasAposEncerrar ? `<p class="aviso">${f.paradasAposEncerrar === 1 ? 'Chegou 1 parada' : `Chegaram ${f.paradasAposEncerrar} paradas`} do celular de ${escapar(primeiroNome(f.condutor))} depois do encerramento. Confira o itinerário.</p>` : '') });
  }

  let filtro = 'todas';

  function desenhar() {
    const caixa = $('#equipe');
    if (anteriores) { desenharAnteriores(caixa); return; }
    if (document.body.dataset.tela === 'equipe') $('#btnVoltar').hidden = true;
    const abertas = emAberto(), finais = finalizadasHoje();
    const naoImpressas = doDia().filter(f => !f.impressaEm);
    const alertas = modoAdm() ? frs.filter(comAlerta) : [];
    const chip = (id, rotulo, n, alerta) => `<button type="button" class="filtro${filtro === id ? ' ativo' : ''}${alerta && n ? ' filtro-alerta' : ''}" data-filtro="${id}">${rotulo}${n != null ? ` <b>${n}</b>` : ''}</button>`;
    let html = `<div class="ola"><h2>${saudacao()}, ${escapar(primeiroNome(eu().nome))}</h2><p>${escapar(new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }))}</p></div>
      ${bannerPedidos()}
      <div class="barra-chefe">
        <button type="button" class="btn btn-principal" id="btnPreparar">${F.ic('mais')}Preparar FR</button>
        <button type="button" class="btn btn-claro" id="btnImprimirDia">${F.ic('imprimir')}Imprimir do dia</button>
        <button type="button" class="btn btn-claro" id="btnAnteriores">${F.ic('calendario')}Dias anteriores</button>
        ${global.FrBackup && global.FrBackup.suportado ? `<button type="button" class="btn btn-claro" id="btnConfigImpressao" title="Impressão e backup">${F.ic('backup')}Backup</button>` : ''}
      </div>
      <div class="filtros">${chip('todas', 'Todas')}${chip('abertas', 'Em aberto', abertas.length)}${chip('finais', 'Finalizadas', finais.length)}${chip('naoimp', 'Não impressas', naoImpressas.length, true)}${modoAdm() ? chip('alertas', 'Com alerta', alertas.length, true) : ''}</div>`;
    if (!carregado) html += '<div class="vazio"><div class="girando"></div><p>Carregando as FRs da equipe…</p></div>';
    else {
      const card = f => (f.status === 'aberta' || f.status === 'preparada') ? cartaoAberto(f) : cartaoFinal(f);
      let lista = '';
      if (filtro === 'naoimp') {
        lista = `<h3 class="secao">Não impressas</h3>` + (naoImpressas.length ? naoImpressas.map(card).join('') : '<p class="dica">Todas as FRs de hoje já foram impressas.</p>');
      } else if (filtro === 'alertas') {
        lista = `<h3 class="secao">Com alerta</h3>` + (alertas.length ? alertas.map(card).join('') : '<p class="dica">Nenhuma FR com alerta agora.</p>');
      } else {
        if (filtro !== 'finais') lista += `<h3 class="secao">Em aberto</h3>` + (abertas.length ? abertas.map(cartaoAberto).join('')
          : '<p class="dica">Nenhuma FR em aberto. Toque em "Preparar FR" para montar a de um funcionário.</p>');
        if (filtro !== 'abertas') lista += `<h3 class="secao">Finalizadas hoje</h3>` + (finais.length ? finais.map(f => cartaoFinal(f)).join('')
          : '<p class="dica">Nenhuma FR encerrada hoje ainda.</p>');
      }
      html += L.painel(lista);
    }
    caixa.innerHTML = html;
    $$('[data-filtro]', caixa).forEach(b => b.addEventListener('click', () => {
      filtro = filtro === b.dataset.filtro ? 'todas' : b.dataset.filtro;
      desenhar();
    }));
    const bp = $('#btnPedidos');
    if (bp) bp.addEventListener('click', () => global.FrAdm.irPara('funcionarios'));
    $('#btnPreparar').addEventListener('click', preparar);
    $('#btnImprimirDia').addEventListener('click', folhaImprimirDia);
    $('#btnAnteriores').addEventListener('click', abrirAnteriores);
    const cfg = $('#btnConfigImpressao');
    if (cfg) cfg.addEventListener('click', configImpressao);
    ligarAcoes(caixa, frs);
  }

  function ligarAcoes(caixa, lista) {
    L.ligar(caixa, lista, {
      acoes: {
        editar, passar, cancelar, papel: receberPapel, imprimir, pdf: verPdf, liberar, encerrar: encerrarPorEle, paraPapel: passarParaPapel,
        corrigir: f => global.FrAdm.acaoFr('corrigir', f), compartilhar: f => global.FrAdm.acaoFr('compartilhar', f), excluir: f => global.FrAdm.acaoFr('excluir', f),
      },
      // O chefe não vê a FR que está em serviço no app do funcionário (o ADM vê todas)
      podeVer: f => modoAdm() || liberada(f),
      bloqueada: f => `FR em serviço no celular de ${primeiroNome(f.condutor)}. O papel fica disponível quando ele encerrar.`,
      imprimir, verPdf,
    });
  }

  // ---------- ações de uma FR ----------
  const erro = e => F.avisar('Não foi possível: ' + (e.code === 'permission-denied' ? 'sem permissão' : e.message || e), 'erro');
  const marcarImpressas = lista => Db.marcarImpressas(lista.map(f => f.id), eu().nome).catch(() => {});

  // Imprimir vai direto para a impressão (a cópia de backup é feita na hora de imprimir)
  function imprimir(f) {
    F.imprimirVarias([f], marcarImpressas).catch(erro);
  }
  // Ver a FR (visor com zoom) com os botões de sempre; Editar quando o chefe pode mexer
  function verPdf(f) {
    const podeEditar = modoAdm() ? f.status !== 'cancelada' : (f.status === 'fechada' || (f.status === 'preparada' && f.preparadaPor));
    F.verPdf(f, { aoImprimir: marcarImpressas, editar: podeEditar && (() => (modoAdm() ? global.FrAdm.acaoFr('corrigir', f) : editar(f))) });
  }

  // FR encerrada sem querer: volta a ficar em serviço e o celular do funcionário pega de novo
  async function liberar(f) {
    if (!(await F.confirmar('Liberar a FR de novo?', `A FR de ${f.condutor} (${nomeVeiculo(f)}) volta a ficar em serviço e aparece de novo no celular dele para continuar e encerrar.`, 'Liberar', false))) return;
    Db.reabrirFrChefe(f.id).then(() => F.avisar('FR liberada')).catch(erro);
  }

  async function cancelar(f) {
    const txt = f.status === 'aberta'
      ? `A FR de ${f.condutor} (${nomeVeiculo(f)}) está em serviço. Ela some do celular dele e do sistema, e o veículo continua com o km de antes.`
      : `A FR de ${f.condutor} (${nomeVeiculo(f)}) será apagada.`;
    if (!(await F.confirmar('Cancelar a FR?', txt, 'Cancelar a FR'))) return;
    Db.cancelarFrChefe(f, eu().nome).then(() => F.avisar('FR cancelada')).catch(erro);
  }

  // Funcionários que podem receber uma FR (escolha em lista, com busca)
  // Quem pode receber uma FR: funcionário aprovado, sem os chefes e sem o desenvolvedor (cargo "Dev")
  const ehDev = x => /^(dev|desenvolvedor)/i.test(F.chaveLocal(x.cargo || '').trim());
  const recebeFr = x => x.aprovado && x.papel !== 'chefe' && !ehDev(x);
  function escolhaEquipe(excluir) {
    return equipe.filter(x => recebeFr(x) && x.rgf !== excluir).sort((a, b) => (a.nome || '').localeCompare(b.nome || ''));
  }

  function passar(f) {
    const lista = escolhaEquipe(f.rgf);
    F.folhaForm({
      titulo: 'Passar a FR',
      botao: 'Passar a FR',
      html: `<p class="dica">FR de ${escapar(nomeVeiculo(f))} ${f.placa ? escapar(f.placa) : ''}, hoje com <b>${escapar(f.condutor)}</b>. Para quem ela vai?</p>
        ${lista.length ? `<div class="chips chips-quebra">${lista.map(x => `<button type="button" class="chip" data-escolha="${escapar(x.rgf)}">${escapar(x.nome)}</button>`).join('')}</div>` : '<p class="aviso">Ninguém mais na equipe.</p>'}`,
      aoAbrir: corpo => $$('[data-escolha]', corpo).forEach(c => c.addEventListener('click', () => {
        $$('[data-escolha]', corpo).forEach(o => o.classList.toggle('ativo', o === c));
      })),
      aoOk: async corpo => {
        const c = $('[data-escolha].ativo', corpo);
        const novo = c && funcionario(c.dataset.escolha);
        if (!novo) { F.avisar('Escolha o funcionário', 'erro'); return false; }
        try { await Db.passarFr(f.id, novo, quem()); F.avisar(`FR passada para ${primeiroNome(novo.nome)}`); }
        catch (e) { erro(e); return false; }
      },
    });
  }

  // Corrige na ficha completa (a mesma do funcionário); grava ao voltar
  function editar(f) {
    global.FrFicha.editarFr(f, { salvar: (x, antes) => Db.salvarFrChefe(x, eu().nome, veiculo(x.veiculoId), antes), voltar: abrir, destaque: true, aoImprimir: marcarImpressas });
  }

  // A FR feita no papel voltou: o chefe anota o km (para o próximo dia sair certo) e ela encerra
  function receberPapel(f) {
    const m = F.medidor(f);
    const v = veiculo(f.veiculoId);
    const saida = f.partida_km || f.kmEsperado || '';
    F.folhaForm({
      titulo: f.status === 'preparada' ? 'Recebi o papel' : 'Anotar km',
      botao: f.status === 'preparada' ? 'Encerrar a FR' : 'Salvar',
      // Do papel só interessa o km de retorno: o resto já veio na preparação
      html: `<div class="papel-veiculo">${F.placaHtml(f)}<span class="frota-nome"><b>${escapar(nomeVeiculo(f))}</b><small>${escapar(f.condutor || '')} · ${escapar(F.dataCurta(f.data))}</small></span></div>
        ${saida ? `<p class="papel-saida"><span>Saída</span><b>${escapar(saida)} ${m.un}</b></p>` : ''}
        <label class="campo"><span>${m.Nome} de retorno (do papel)</span><input id="rpRetorno" class="campo-grande" inputmode="${m.teclado}" autocomplete="off" value="${escapar(f.retorno_km || '')}"></label>
        <p class="dica">Confira com o papel e salve. O veículo fica com este ${m.nome} e a próxima FR já sai com ele.</p>`,
      aoAbrir: () => setTimeout(() => { const c = $('#rpRetorno'); if (c) c.focus(); }, 250),
      aoOk: async () => {
        const dados = { partida_km: saida, retorno_km: $('#rpRetorno').value.trim() };
        if (!dados.retorno_km) { F.avisar(`Digite o ${m.nome} de retorno`, 'erro'); return false; }
        const a = m.ler(dados.partida_km), b = m.ler(dados.retorno_km);
        if (a != null && b != null && b < a && !(await F.confirmar(`Conferir o ${m.nome}`, `O retorno (${m.texto(b)}) é menor que a saída (${m.texto(a)}). Está certo?`, 'Está certo', false))) return false;
        if (a != null && b != null && b - a > (m.horimetro ? 24 : 800) && !(await F.confirmar(`Conferir o ${m.nome}`, `Foram ${m.texto(b - a)} ${m.un} no dia. Está certo?`, 'Está certo', false))) return false;
        if (v && b != null && v.ultimoKm != null && b < v.ultimoKm) F.avisar(`O veículo já tem ${m.texto(v.ultimoKm)} ${m.un} registrado: ele fica com esse`);
        try {
          const msg = await Db.receberPapel(f, dados, v, eu().nome);
          const eraAberta = f.status === 'preparada';
          Object.assign(f, dados, { status: 'fechada', recebidaPor: eu().nome });
          F.avisar(eraAberta ? 'FR encerrada' : msg);
          if (anteriores) desenhar();
        } catch (e) { erro(e); return false; }
      },
    });
  }

  // ---------- encerrar a FR que o funcionário esqueceu aberta ----------
  // Já vem com o último lançamento dele (a última chegada); o chefe confere, muda o que quiser e encerra.
  function ultimoLancamento(f) {
    const it = f.itinerario || [];
    for (let i = it.length - 1; i >= 0; i--) {
      if (it[i].chegada_km || it[i].chegada_hora) return { km: it[i].chegada_km || '', hora: it[i].chegada_hora || '', local: it[i].local || 'Parada' };
    }
    return { km: f.partida_km || '', hora: '', local: '' };
  }
  function encerrarPorEle(f) {
    const m = F.medidor(f);
    const v = veiculo(f.veiculoId);
    const u = ultimoLancamento(f);
    const it = f.itinerario || [];
    const andando = it.length && !it[it.length - 1].chegada_hora ? it[it.length - 1] : null;
    const COMB = ['1/4', '1/2', '3/4', 'cheio'];
    let comb = COMB.includes(f.combustivel_retorno) ? f.combustivel_retorno : '';
    const veio = '<small class="veio-ultimo">✓ da última chegada</small>';
    F.folhaForm({
      titulo: `Encerrar a FR de ${primeiroNome(f.condutor)}`,
      botao: `Encerrar a FR de ${primeiroNome(f.condutor)}`,
      html: `<div class="papel-veiculo">${F.placaHtml(f)}<span class="frota-nome"><b>${escapar(nomeVeiculo(f))}</b><small>${escapar(f.condutor || '')} · ${escapar(F.dataCurta(f.data))}</small></span></div>
        <div class="ultimo-lanc"><span>Saiu: <b>${escapar(f.partida_hora || '--:--')} com ${escapar(f.partida_km || '?')} ${m.un}</b></span>
          ${u.local ? `<span>Última chegada: <b>${escapar(u.local)} · ${escapar(u.hora || '--:--')} · ${escapar(u.km || '?')} ${m.un}</b></span>` : '<span>Nenhuma chegada registrada.</span>'}
          ${andando ? `<span class="txt-aviso">A parada "${escapar(andando.local || 'Parada')}" está sem chegada: o retorno vai ser a chegada dela.</span>` : ''}</div>
        <div class="grade">
          <label class="campo"><span>${m.Nome} de retorno</span><input id="epKm" inputmode="${m.teclado}" autocomplete="off" value="${escapar(u.km)}">${u.local && u.km ? veio : ''}</label>
          <label class="campo"><span>Hora de retorno</span><input id="epHora" type="time" value="${escapar(u.hora)}">${u.local && u.hora ? veio : ''}</label>
        </div>
        <div class="campo"><span>Combustível na volta (opcional)</span>
          <div class="segmentos" id="epComb">${COMB.map(c => `<button type="button" data-valor="${c}" class="${comb === c ? 'ativo' : ''}">${c === 'cheio' ? 'Cheio' : c}</button>`).join('')}</div></div>
        <label class="campo"><span>Ocorrências (opcional)</span><textarea id="epOcorrencias" rows="2" autocapitalize="sentences" placeholder="Nenhuma">${escapar(f.ocorrencias || '')}</textarea></label>`,
      aoAbrir: corpo => {
        $('#epComb', corpo).addEventListener('click', e => {
          const b = e.target.closest('[data-valor]');
          if (!b) return;
          comb = comb === b.dataset.valor ? '' : b.dataset.valor;
          $$('#epComb button', corpo).forEach(o => o.classList.toggle('ativo', o.dataset.valor === comb));
        });
      },
      aoOk: async () => {
        const km = $('#epKm').value.trim(), hora = $('#epHora').value;
        if (!km) { F.avisar(`Digite o ${m.nome} de retorno`, 'erro'); return false; }
        if (!hora) { F.avisar('Digite a hora de retorno', 'erro'); return false; }
        const a = m.ler(f.partida_km), b = m.ler(km);
        if (a != null && b != null && b < a) { F.avisar(`Verifique a quilometragem: está menor que a de saída (${m.texto(a)})`, 'erro'); return false; }
        if (a != null && b != null && b - a > (m.horimetro ? 24 : 800) && !(await F.confirmar(`Conferir o ${m.nome}`, `Foram ${m.texto(b - a)} ${m.un} no dia. Está certo?`, 'Está certo', false))) return false;
        const x = JSON.parse(JSON.stringify(Object.assign({}, f, { retorno_km: km, retorno_hora: hora })));
        const fim = x.itinerario.length && !x.itinerario[x.itinerario.length - 1].chegada_hora ? x.itinerario[x.itinerario.length - 1] : null;
        if (fim) { fim.chegada_km = km; fim.chegada_hora = hora; }
        // Defeitos marcados com X pelo funcionário continuam abertos no veículo (como quando ele encerra)
        const antes = {};
        ((v && v.defeitosAbertos) || []).forEach(d => { antes[d.id] = d.desde; });
        const ch = x.checklist || {};
        const defeitosAbertos = F.ITENS.filter(i => ch[i.id] === 'x' && F.ehDefeito(i.id))
          .map(i => ({ id: i.id, nome: i.nome, descricao: (x.defeitosItens || {})[i.id] || '', desde: antes[i.id] || x.data }));
        const dados = { retorno_km: km, retorno_hora: hora, ocorrencias: $('#epOcorrencias').value.trim(), itinerario: x.itinerario, defeitosAbertos,
          defeitos: x.defeitosEditado ? (x.defeitos || '') : F.textoDefeitos(x) };
        if (comb) dados.combustivel_retorno = comb;
        try {
          await Db.encerrarFrChefe(f, dados, v, eu().nome);
          Object.assign(f, dados, { status: 'fechada', encerradaPor: eu().nome });
          F.avisar(`FR de ${primeiroNome(f.condutor)} encerrada`);
          desenhar();
        } catch (e) { erro(e); return false; }
      },
    });
  }

  // ---------- passar a FR em serviço para o papel ----------
  async function passarParaPapel(f) {
    const n = (f.itinerario || []).length;
    if (!(await F.confirmar('Passar para o papel?', `A FR de ${primeiroNome(f.condutor)} sai do celular dele e é impressa com o que já foi preenchido (saída, inspeção${n ? ` e ${n} ${n === 1 ? 'parada' : 'paradas'}` : ''}). Ele completa o resto à mão. Quando o papel voltar, use "Recebi papel".`, 'Imprimir e passar', false))) return;
    try {
      await Db.passarParaPapel(f, quem());
      Object.assign(f, { status: 'preparada', noPapel: true, preparadaPor: quem() });
      desenhar();
      F.avisar(`FR de ${primeiroNome(f.condutor)} passada para o papel`);
      F.imprimirVarias([f], marcarImpressas).catch(erro);
    } catch (e) { erro(e); }
  }

  // ---------- imprimir as FRs do dia ----------
  function folhaImprimirDia() {
    const lista = doDia().sort((a, b) => (a.condutor || '').localeCompare(b.condutor || ''));
    if (!lista.length) { F.avisar('Nenhuma FR hoje ainda'); return; }
    const marcadas = new Set(lista.filter(f => !f.impressaEm).map(f => f.id));
    const botao = () => { const n = marcadas.size; return n ? `Imprimir ${n} ${n === 1 ? 'FR' : 'FRs'}` : 'Marque as FRs'; };
    F.folhaForm({
      titulo: 'Imprimir FRs do dia',
      botao: botao(),
      html: `<p class="dica">As já impressas ficam desmarcadas. Cada FR sai em uma folha, frente e verso${global.FrBackup && global.FrBackup.suportado ? ', e uma cópia vai para a pasta de backup' : ''}.</p>
        <div class="lista-marcar">${lista.map(f => `<button type="button" class="opcao-marcar ${marcadas.has(f.id) ? 'on' : ''}" data-marcar="${escapar(f.id)}">
          <span class="caixinha"></span><span class="frota-nome"><b>${escapar(f.condutor)}</b><small>${escapar([nomeVeiculo(f), f.placa, f.status === 'aberta' ? 'em serviço' : f.status === 'preparada' ? 'no papel' : rodado(f)].filter(Boolean).join(' · '))}</small></span>
          ${f.impressaEm ? '<span class="selo selo-ok">Já impressa</span>' : '<span class="selo">Não impressa</span>'}</button>`).join('')}</div>`,
      aoAbrir: corpo => $$('[data-marcar]', corpo).forEach(b => b.addEventListener('click', () => {
        const id = b.dataset.marcar;
        if (marcadas.has(id)) marcadas.delete(id); else marcadas.add(id);
        b.classList.toggle('on', marcadas.has(id));
        $('#folhaFormOk').textContent = botao();
      })),
      aoOk: async () => {
        const escolhidas = lista.filter(f => marcadas.has(f.id));
        if (!escolhidas.length) { F.avisar('Marque as FRs para imprimir', 'erro'); return false; }
        F.fecharFolha('folhaForm');
        try { await F.imprimirVarias(escolhidas, marcarImpressas); }
        catch (e) { F.avisar('Não foi possível imprimir: ' + e.message, 'erro'); }
      },
    });
  }

  // ---------- dias anteriores ----------
  async function abrirAnteriores() {
    anteriores = { lista: [], ultimo: null, fim: false, carregando: true };
    desenhar();
    if (F.armarVoltar) F.armarVoltar();
    await carregarMais();
  }
  async function carregarMais() {
    anteriores.carregando = true;
    await F.chefePronto(); // o celular precisa estar registrado como chefe para ler as FRs
    try {
      const r = await Db.frsAnteriores(F.hoje(), anteriores.ultimo);
      if (!anteriores) return;
      anteriores.lista = anteriores.lista.concat(r.lista.filter(f => f.status !== 'cancelada'));
      anteriores.ultimo = r.ultimo;
      anteriores.fim = r.lista.length < 40;
    } catch (e) { erro(e); }
    if (!anteriores) return;
    anteriores.carregando = false;
    desenhar();
  }
  function desenharAnteriores(caixa) {
    const a = anteriores;
    const grupos = {};
    a.lista.forEach(f => { (grupos[f.data] = grupos[f.data] || []).push(f); });
    // O voltar é o botão do topo, como nas outras telas
    $('#btnVoltar').hidden = false;
    let html = `<h2 class="titulo-tela">Dias anteriores</h2>
      <p class="dica">As FRs ficam no sistema por 30 dias depois de abertas. As preparadas que não voltaram fecharam sozinhas: use "Anotar km" quando o papel chegar.</p>`;
    let lista = '';
    Object.keys(grupos).sort().reverse().forEach(d => {
      lista += `<h3 class="secao">${escapar(new Date(d + 'T12:00').toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit' }))}</h3>
        ${grupos[d].sort((x, y) => (x.condutor || '').localeCompare(y.condutor || '')).map(f => (f.status === 'aberta' || f.status === 'preparada') ? cartaoAberto(f) : cartaoFinal(f)).join('')}`;
    });
    if (a.carregando) lista += '<div class="vazio"><div class="girando"></div></div>';
    else if (!a.lista.length) lista += '<div class="vazio"><p>Nenhuma FR nos dias anteriores.</p></div>';
    else if (!a.fim) lista += '<button type="button" class="btn btn-claro" id="btnMaisAnteriores">Carregar mais</button>';
    caixa.innerHTML = html + L.painel(lista);
    const mais = $('#btnMaisAnteriores');
    if (mais) mais.addEventListener('click', carregarMais);
    ligarAcoes(caixa, a.lista);
  }

  // ---------- impressão e backup (computador) ----------
  async function configImpressao() {
    const B = global.FrBackup;
    const h = await B.pasta();
    const ok = h && await B.liberada(false);
    F.folhaForm({
      titulo: 'Impressão e backup',
      botao: 'Fechar',
      semCancelar: true,
      html: `<h3 class="secao">Pasta de backup das FRs</h3>
        <p class="dica">${h ? `Pasta: <b>${escapar(h.name)}</b> › ano-mês › FR_NOME_DATA.pdf${ok ? '' : '<br><span class="txt-aviso">O navegador precisa da sua licença de novo: toque em "Liberar".</span>'}`
          : 'Nenhuma pasta escolhida. Escolha uma pasta (ex.: Documentos › FR-Backup) e cada FR impressa neste computador ganha uma cópia lá, separada por mês.'}</p>
        <div class="acoes">
          <button type="button" class="link" id="cfgPasta">${h ? 'Trocar pasta' : 'Escolher pasta'}</button>
          ${h && !ok ? '<button type="button" class="link" id="cfgLiberar">Liberar</button>' : ''}
          ${h ? '<button type="button" class="link link-perigo" id="cfgEsquecer">Parar o backup</button>' : ''}
        </div>
        <p class="dica">O sistema guarda as FRs por 30 dias. As cópias desta pasta ficam para sempre.</p>
        <h3 class="secao">Impressora: frente e verso sem perguntar</h3>
        <ol class="guia">
          <li>No Windows, abra <b>Configurações › Impressoras</b>, escolha a impressora e deixe como <b>padrão</b>.</li>
          <li>Em <b>Preferências de impressão</b>, marque <b>Frente e verso › Virar na borda longa</b> e papel <b>A4</b>.</li>
          <li>Crie um atalho do Chrome na área de trabalho e, em <b>Propriedades › Destino</b>, acrescente no fim:<br><code>--kiosk-printing</code></li>
          <li>Abra o FR por esse atalho: "Imprimir" vai direto para a impressora, já em frente e verso.</li>
        </ol>
        <p class="dica">Sem o atalho, na tela de impressão escolha: <b>Mais definições › Imprimir dos dois lados</b> (borda longa).</p>`,
      aoAbrir: corpo => {
        const refazer = () => { F.fecharFolha('folhaForm'); setTimeout(configImpressao, 50); };
        $('#cfgPasta', corpo).addEventListener('click', async () => {
          try { await B.escolher(); F.avisar('Pasta de backup escolhida'); refazer(); }
          catch (e) { if (e.name !== 'AbortError') F.avisar('Não foi possível usar essa pasta', 'erro'); }
        });
        const lib = $('#cfgLiberar', corpo);
        if (lib) lib.addEventListener('click', async () => { if (await B.liberada(true)) refazer(); });
        const esq = $('#cfgEsquecer', corpo);
        if (esq) esq.addEventListener('click', async () => { await B.esquecer(); F.avisar('Backup desligado'); refazer(); });
      },
      aoOk: () => {},
    });
  }

  // =====================================================================
  // Preparar FR (passo a passo)
  // =====================================================================
  const PASSOS = ['Funcionário', 'Veículo', 'Serviço'];
  let passo = 1;
  let rascunho = null;
  const COMBUSTIVEIS = ['cheio', '3/4', '1/2', '1/4'];

  function preparar() {
    rascunho = { rgf: null, veiculoId: undefined, descricao: '', data: F.hoje(), km: '', hora: '', portaria: '', combustivel: '', extras: false, papel: false, local: '', retorno_km: '', retorno_hora: '', ocorrencias: '' };
    passo = 1;
    busca = '';
    F.mostrarTela('preparar');
    desenharPasso();
  }
  let busca = '';

  // Quem já está com FR (aberta ou preparada) hoje, e quais veículos estão em uso
  const ocupacao = () => frs.filter(f => (f.status === 'aberta' || f.status === 'preparada') && f.data <= rascunho.data);

  // A FR vai para o celular do funcionário (e não é impressa agora)?
  const noCelular = () => usaApp(funcionario(rascunho.rgf)) && !rascunho.extras && !rascunho.papel;

  function desenharPasso() {
    $('#prepararPassos').innerHTML = PASSOS.map((n, i) =>
      `<span class="${i + 1 < passo ? 'feito' : i + 1 === passo ? 'atual' : ''}">${i + 1}. ${n}</span>`).join('');
    $('#btnPrepararVoltar').textContent = passo === 1 ? 'Cancelar' : 'Voltar';
    $('#btnPrepararAvancar').hidden = passo < 3;
    // Quem usa o app recebe a FR no celular: o chefe não imprime antes de ela ser encerrada
    const app = noCelular();
    $('#btnPrepararSo').hidden = passo !== 3 || app;
    $('#btnPrepararAvancar').textContent = app ? 'Salvar e enviar' : 'Salvar e imprimir';
    $('#prepararRodape').classList.toggle('tres', passo === 3 && !app);
    [null, passoFuncionario, passoVeiculo, passoServico][passo]($('#preparar'));
    previa();
  }

  function passoFuncionario(caixa) {
    caixa.innerHTML = `<h2 class="titulo-tela">Para quem é a FR?</h2>
      <label class="campo"><input id="ppBusca" placeholder="Buscar funcionário (nome ou RGF)" value="${escapar(busca)}"></label>
      <div class="lista-veiculos" id="ppEquipe"></div>`;
    const desenharLista = () => {
      const q = F.chaveLocal(busca);
      const ocup = ocupacao();
      const lista = escolhaEquipe(null).filter(x => !q || F.chaveLocal(x.nome).includes(q) || String(x.rgf).includes(q));
      $('#ppEquipe').innerHTML = lista.length ? lista.map(x => {
        const fr = ocup.find(f => f.rgf === x.rgf);
        const selo = fr ? (fr.status === 'aberta' ? ['', 'Já tem FR aberta'] : ['', 'Já tem FR preparada'])
          : usaApp(x) ? (x.preferePapel ? ['selo-mista', 'Tem o app, usa papel'] : ['selo-ok', 'Usa o app']) : ['selo-papel', 'Só papel'];
        return `<button type="button" class="veiculo ${fr ? 'off' : ''}" data-func="${escapar(x.rgf)}">
          <span class="avatar">${escapar(iniciais(x.nome))}</span>
          <span class="veiculo-info"><b>${escapar(x.nome)}</b><small>RGF ${escapar(x.rgf)} · ${escapar(x.cargo || '')}</small>
            <span class="selo ${selo[0]}">${selo[1]}</span></span></button>`;
      }).join('') : `<p class="dica">${equipe.length ? 'Ninguém com esse nome.' : 'Carregando a equipe…'}</p>`;
    };
    desenharLista();
    $('#ppBusca').addEventListener('input', e => { busca = e.target.value; desenharLista(); });
    $('#ppEquipe').addEventListener('click', async e => {
      const b = e.target.closest('[data-func]');
      if (!b) return;
      if (b.classList.contains('off')) {
        const fr = ocupacao().find(f => f.rgf === b.dataset.func);
        if (!(await F.confirmar('Já tem FR', `${fr.condutor} já tem uma FR ${fr.status === 'aberta' ? 'aberta' : 'preparada'} (${nomeVeiculo(fr)}). Preparar outra mesmo assim?`, 'Preparar outra', false))) return;
      }
      rascunho.rgf = b.dataset.func;
      rascunho.papel = vaiNoPapel(funcionario(rascunho.rgf));
      passo = 2;
      desenharPasso();
    });
  }

  function passoVeiculo(caixa) {
    const f = funcionario(rascunho.rgf) || {};
    const lista = F.veiculos || [];
    caixa.innerHTML = `<h2 class="titulo-tela">Qual veículo?</h2><p class="dica">FR de ${escapar(primeiroNome(f.nome))}</p>
      ${lista.length > 6 ? '<label class="campo"><input id="ppBuscaV" placeholder="Buscar por placa, modelo ou tombamento" autocomplete="off"></label>' : ''}
      <div class="lista-veiculos" id="ppVeiculos"></div>
      <button type="button" class="btn btn-texto" id="ppSemVeiculo">Veículo fora da lista (preencher no papel)</button>`;
    const desenharLista = filtro => {
      const q = (filtro || '').toLowerCase();
      const ocup = ocupacao();
      $('#ppVeiculos').innerHTML = lista.filter(v => !q || [v.placa, v.modelo, v.marca, v.tombamento].join(' ').toLowerCase().includes(q)).map(v => {
        const m = F.medidor(v);
        const uso = ocup.find(x => x.veiculoId === v.id);
        const lic = F.alertaLicenciamento(v);
        const rev = global.FrDia.alertaRevisao(v);
        const def = (v.defeitosAbertos || []).length;
        return `<button type="button" class="veiculo ${uso ? 'off' : ''}" data-id="${escapar(v.id)}">
          <span class="veic-id">${F.iconeVeiculo(v)}${F.placaHtml(v)}</span>
          <span class="veiculo-info"><b>${escapar(nomeVeiculo(v))}</b>
            <small>${uso ? `${uso.status === 'aberta' ? 'Em uso por' : 'Preparada para'} ${escapar(primeiroNome(uso.condutor))}${uso.status === 'aberta' && uso.partida_hora ? ' desde ' + escapar(uso.partida_hora) : ''}`
              : `${v.tombamento ? 'Tomb. ' + escapar(v.tombamento) + ' · ' : ''}${v.ultimoKm != null ? 'último ' + m.nome + ' ' + escapar(m.grande(v.ultimoKm)) + (m.horimetro ? ' h' : '') : 'sem ' + m.nome}`}</small>
            ${def ? `<small class="txt-erro">${def} ${def === 1 ? 'defeito aberto' : 'defeitos abertos'}</small>` : ''}
            ${rev ? `<small class="txt-aviso">${escapar(rev)}</small>` : ''}
            ${lic ? `<small class="${lic.vencido ? 'txt-erro' : 'txt-aviso'}">${escapar(lic.texto)}</small>` : ''}
          </span></button>`;
      }).join('') || '<p class="dica">Nenhum veículo.</p>';
    };
    desenharLista('');
    const bv = $('#ppBuscaV');
    if (bv) bv.addEventListener('input', () => desenharLista(bv.value));
    $('#ppVeiculos').addEventListener('click', async e => {
      const b = e.target.closest('.veiculo');
      if (!b) return;
      if (b.classList.contains('off')) {
        const uso = ocupacao().find(x => x.veiculoId === b.dataset.id);
        if (!(await F.confirmar('Veículo em uso', `${nomeVeiculo(uso)} está ${uso.status === 'aberta' ? 'em uso por' : 'preparado para'} ${uso.condutor}. Usar mesmo assim?`, 'Usar', false))) return;
      }
      if (rascunho.veiculoId !== b.dataset.id) {
        // Km (ou horímetro) de saída já vem com o último registro do veículo; o chefe muda se precisar
        const v = veiculo(b.dataset.id);
        rascunho.km = v && v.ultimoKm != null ? F.medidor(v).texto(v.ultimoKm) : '';
      }
      rascunho.veiculoId = b.dataset.id;
      passo = 3;
      desenharPasso();
    });
    $('#ppSemVeiculo').addEventListener('click', () => { rascunho.veiculoId = null; rascunho.km = ''; passo = 3; desenharPasso(); });
  }

  function passoServico(caixa) {
    const f = funcionario(rascunho.rgf) || {};
    const v = veiculo(rascunho.veiculoId);
    const recentes = F.descricoesRecentes();
    const m = F.medidor(v);
    caixa.innerHTML = `<h2 class="titulo-tela">Qual é o serviço?</h2><p class="dica">${escapar(primeiroNome(f.nome))} · ${escapar(v ? nomeVeiculo(v) : 'veículo no papel')}</p>
      <div class="cartao cartao-solto">
        <label class="campo"><span>O que vai ser feito e onde</span><textarea id="ppDescricao" rows="4" autocapitalize="sentences">${escapar(rascunho.descricao)}</textarea></label>
        <small class="medidor" id="ppMedidor"></small>
        ${recentes.length ? `<p class="dica">Usadas antes (toque para repetir):</p><div class="chips chips-quebra">${recentes.map(t => `<button type="button" class="chip" data-desc="${escapar(t)}">${escapar(t)}</button>`).join('')}</div>` : ''}
        <label class="campo"><span>Data da FR</span><input id="ppData" type="date" value="${escapar(rascunho.data)}"></label>
      </div>
      <div class="cartao cartao-solto" id="ppSaida">
        <h3 class="secao">Saída</h3>
        <div class="grade">
          <label class="campo"><span>${m.Nome} de saída</span><input id="ppKm" inputmode="${m.teclado}" autocomplete="off" value="${escapar(rascunho.km)}" placeholder="Pode deixar em branco"></label>
          <label class="campo"><span>Horário de saída</span><span class="hora"><input id="ppHora" type="time" value="${escapar(rascunho.hora)}"><button type="button" class="agora" id="ppHoraAgora">Agora</button></span></label>
        </div>
        ${v && v.ultimoKm != null ? `<p class="dica">Último registro do veículo: <b>${escapar(m.grande(v.ultimoKm))} ${m.un}</b> <button type="button" class="link" id="ppKmUltimo">Usar de novo</button></p>` : ''}
        <div class="campo"><span>Combustível na saída</span>
          <div class="segmentos" id="ppComb">${COMBUSTIVEIS.map(c => `<button type="button" data-valor="${c}" class="${rascunho.combustivel === c ? 'ativo' : ''}">${c === 'cheio' ? 'Cheio' : c}</button>`).join('')}</div>
        </div>
        <label class="campo"><span>Horário na portaria</span><span class="hora"><input id="ppPortaria" type="time" value="${escapar(rascunho.portaria)}"><button type="button" class="agora" id="ppPortariaAgora">Agora</button></span></label>
        <p class="dica">Tudo isso pode ficar em branco: o funcionário anota na hora de sair.</p>
      </div>
      <button type="button" class="btn btn-texto link-completa" id="ppCompleta" aria-expanded="${rascunho.extras}">${rascunho.extras ? 'Esconder os campos extras' : 'O funcionário esqueceu? Adicionar campos'}</button>
      ${rascunho.extras ? `<div class="cartao cartao-solto extras-esqueceu" id="ppExtras">
        <p class="dica">Preencha o que o funcionário esqueceu. A FR sai impressa para ele terminar a mão.</p>
        <label class="campo"><span>Itinerário (para onde foi)</span><input id="ppLocal" autocomplete="off" value="${escapar(rascunho.local)}"></label>
        <div class="grade">
          <label class="campo"><span>${m.Nome} de retorno</span><input id="ppRetKm" inputmode="${m.teclado}" autocomplete="off" value="${escapar(rascunho.retorno_km)}"></label>
          <label class="campo"><span>Horário de retorno</span><input id="ppRetHora" type="time" value="${escapar(rascunho.retorno_hora)}"></label>
        </div>
        <label class="campo"><span>Ocorrências</span><textarea id="ppOcorr" rows="2" autocapitalize="sentences" placeholder="Deixe em branco se não houver">${escapar(rascunho.ocorrencias)}</textarea></label>
        <button type="button" class="btn btn-claro" id="ppFichaCompleta">Abrir a ficha completa (já encerrada)</button>
      </div>` : ''}
      ${usaApp(f) && !rascunho.extras ? `<h3 class="secao">Como ${escapar(primeiroNome(f.nome))} vai fazer a FR?</h3>
        <div class="escolhas-papel" id="ppModo">
          <button type="button" class="escolha-papel${rascunho.papel ? '' : ' ativo'}" data-modo="app" aria-pressed="${!rascunho.papel}"><b><span class="radio"></span>No celular dele</b><small>A FR aparece no app de ${escapar(primeiroNome(f.nome))}. Ele começa, marca as paradas e encerra.</small></button>
          <button type="button" class="escolha-papel${rascunho.papel ? ' ativo' : ''}" data-modo="papel" aria-pressed="${!!rascunho.papel}"><b><span class="radio"></span>No papel</b><small>Você imprime agora e entrega. Não aparece no celular dele. Quando o papel voltar, use "Recebi papel".</small></button>
        </div>`
        : `<p class="aviso">${escapar(primeiroNome(f.nome))} ${usaApp(f) ? 'vai receber a FR impressa' : 'não usa o app'}: imprima a FR e entregue a ele. Quando o papel voltar, toque em "Recebi o papel" e anote o ${m.nome}.</p>`}`;
    $('#ppKm').addEventListener('input', e => { rascunho.km = e.target.value.trim(); previaDepois(); });
    $('#ppCompleta').addEventListener('click', () => { rascunho.extras = !rascunho.extras; desenharPasso(); });
    const modo = $('#ppModo');
    if (modo) modo.addEventListener('click', e => {
      const b = e.target.closest('[data-modo]');
      if (!b) return;
      rascunho.papel = b.dataset.modo === 'papel';
      desenharPasso();
    });
    $$('#ppComb button').forEach(b => b.addEventListener('click', () => {
      rascunho.combustivel = rascunho.combustivel === b.dataset.valor ? '' : b.dataset.valor;
      $$('#ppComb button').forEach(o => o.classList.toggle('ativo', o.dataset.valor === rascunho.combustivel));
      previaDepois();
    }));
    $('#ppHora').addEventListener('input', e => { rascunho.hora = e.target.value; previaDepois(); });
    $('#ppHoraAgora').addEventListener('click', () => { rascunho.hora = $('#ppHora').value = F.agora(); previa(); });
    $('#ppPortaria').addEventListener('input', e => { rascunho.portaria = e.target.value; previaDepois(); });
    $('#ppPortariaAgora').addEventListener('click', () => { rascunho.portaria = $('#ppPortaria').value = F.agora(); previa(); });
    if (rascunho.extras) {
      $('#ppFichaCompleta').addEventListener('click', completa);
      [['ppLocal', 'local'], ['ppRetKm', 'retorno_km'], ['ppRetHora', 'retorno_hora'], ['ppOcorr', 'ocorrencias']].forEach(([id, k]) =>
        $('#' + id).addEventListener('input', e => { rascunho[k] = e.target.value; previaDepois(); }));
    }
    const usar = $('#ppKmUltimo');
    if (usar) usar.addEventListener('click', () => { rascunho.km = $('#ppKm').value = m.texto(v.ultimoKm); previa(); });
    const medir = () => {
      const r = global.FrPdf.medir('descricao', rascunho.descricao || '');
      const el = $('#ppMedidor');
      el.textContent = r && rascunho.descricao.trim() ? (r.cabe ? `${r.usadas} de ${r.total} linhas da FR` : `Não cabe nas ${r.total} linhas da FR`) : '';
      el.classList.toggle('cheio', !!r && !r.cabe);
    };
    $('#ppDescricao').addEventListener('input', e => { rascunho.descricao = e.target.value; medir(); previaDepois(); });
    $('#ppData').addEventListener('input', e => { rascunho.data = e.target.value || F.hoje(); previaDepois(); });
    $$('[data-desc]', caixa).forEach(c => c.addEventListener('click', () => {
      rascunho.descricao = $('#ppDescricao').value = c.dataset.desc;
      medir();
      previa();
    }));
    medir();
  }

  // FR que vai para o banco a partir do rascunho
  function montarFr() {
    const f = funcionario(rascunho.rgf) || {};
    const v = veiculo(rascunho.veiculoId);
    const m = F.medidor(v);
    const x = {
      id: Db.novoId(), status: 'preparada', data: rascunho.data,
      rgf: f.rgf || '', condutor: f.nome || '', cargo: f.cargo || '',
      veiculoId: v ? v.id : null, tombamento: '', marca: '', modelo: '', placa: '', medidor: 'km',
      kmEsperado: '', partida_km: rascunho.km, partida_hora: rascunho.hora || '', portaria_hora: rascunho.portaria || '', combustivel: rascunho.combustivel || '',
      descricao: rascunho.descricao.trim(), checklist: F.checklistTudoOk(), defeitosItens: {}, itinerario: [],
      preparadaPor: quem(),
    };
    // Tem o app, mas a FR vai no papel: não aparece no celular dele
    if (usaApp(f) && rascunho.papel && !rascunho.extras) x.noPapel = true;
    if (v) {
      ['tombamento', 'marca', 'modelo', 'placa'].forEach(k => { x[k] = v[k] || ''; });
      x.medidor = v.medidor === 'horimetro' ? 'horimetro' : 'km';
      x.kmEsperado = v.ultimoKm != null ? m.texto(v.ultimoKm) : '';
      // Vistoria como no celular do funcionário: tudo OK; o que estava com X na FR anterior volta com X (e a descrição)
      (v.defeitosAbertos || []).filter(d => F.ehDefeito(d.id)).forEach(d => {
        x.checklist[d.id] = 'x';
        if (d.descricao) x.defeitosItens[d.id] = d.descricao;
      });
    }
    // "O funcionário esqueceu": o que o chefe já sabe vai impresso, o resto o funcionário completa à mão
    if (rascunho.extras) {
      if (rascunho.local.trim()) x.itinerario = [{ local: rascunho.local.trim() }];
      if (rascunho.retorno_km.trim()) x.retorno_km = rascunho.retorno_km.trim();
      if (rascunho.retorno_hora) x.retorno_hora = rascunho.retorno_hora;
      if (rascunho.ocorrencias.trim()) x.ocorrencias = rascunho.ocorrencias.trim();
    }
    return x;
  }

  // FR que o funcionário esqueceu de fazer: o chefe preenche a ficha inteira e ela já fica encerrada
  async function completa() {
    if (!rascunho.descricao.trim()) { F.avisar('Descreva o serviço', 'erro'); return; }
    const x = montarFr();
    x.checklist = F.checklistTudoOk();
    x.retorno_km = '';
    F.lembrarDescricao(x.descricao);
    Db.criarFrPreparada(x).catch(e => { console.error('[chefe] completa', e); F.avisar('A FR não foi salva: ' + (e.code === 'permission-denied' ? 'sem permissão' : e.message), 'erro'); });
    global.FrFicha.editarFr(x, {
      aviso: `FR completa de ${x.condutor} (${F.dataCurta(x.data)}): preencha saída, itinerário e retorno.`,
      salvar: y => Db.salvarFrChefe(Object.assign(y, { status: 'fechada', completaPor: eu().nome }), eu().nome, veiculo(y.veiculoId)),
      voltar: abrir,
      destaque: true,
      aoImprimir: marcarImpressas,
      descarte: 'A FR que você começou a preencher será apagada.',
      descartar: () => Db.cancelarFrChefe({ id: x.id, status: 'preparada' }, eu().nome).catch(erro),
    });
    F.estado.edicaoAdmMudou = true; // salva (encerrada) mesmo sem mudar nada
  }

  async function salvar(imprimirDepois) {
    if (!rascunho.descricao.trim()) { passo = 3; desenharPasso(); F.avisar('Descreva o serviço', 'erro'); return; }
    const x = montarFr();
    F.lembrarDescricao(x.descricao);
    Db.criarFrPreparada(x).catch(e => { console.error('[chefe] preparar', e); F.avisar('A FR não foi salva: ' + (e.code === 'permission-denied' ? 'sem permissão' : e.message), 'erro'); });
    abrir();
    const f = funcionario(x.rgf);
    const celular = usaApp(f) && !x.noPapel;
    if (celular) global.FrAnim.enviada();
    F.avisar(celular ? `FR preparada: já está no celular de ${primeiroNome(x.condutor)}` : 'FR preparada');
    if (imprimirDepois) {
      try { await F.gerarEMostrarPdf(x, `FR de ${x.condutor} pronta. Imprima e entregue.`, { aoImprimir: marcarImpressas }); }
      catch (e) { F.avisar('Não foi possível gerar o PDF: ' + e.message, 'erro'); }
    }
  }

  // Prévia do papel (computador): a página da frente da FR como vai sair
  let previaTimer = null;
  const previaDepois = () => { clearTimeout(previaTimer); previaTimer = setTimeout(previa, 600); };
  let papelPreparar = null;
  function previa() {
    const caixa = $('#prepararPrevia');
    if (!caixa || !L.comPainel() || !rascunho) return;
    medirTopo();
    if (!papelPreparar) papelPreparar = L.criarPapel($('#prepararPapel'));
    caixa.hidden = false;
    papelPreparar.mostrar(montarFr());
  }

  // Computador: a tela Preparar ocupa tudo abaixo do topo (formulário à esquerda, papel à direita)
  function medirTopo() {
    const topo = document.querySelector('.topo');
    if (topo && topo.offsetHeight) document.documentElement.style.setProperty('--topo-altura', topo.offsetHeight + 'px');
  }
  addEventListener('resize', () => { if (document.body.dataset.tela === 'preparar') medirTopo(); });

  $('#btnPrepararVoltar').addEventListener('click', () => {
    if (passo === 1) { abrir(); return; }
    passo--;
    desenharPasso();
  });
  $('#btnPrepararAvancar').addEventListener('click', () => {
    if (passo === 3) salvar(!noCelular());
  });
  $('#btnPrepararSo').addEventListener('click', () => salvar(false));

  // Botão voltar do Android: dos dias anteriores volta para hoje
  function voltar() {
    if (!anteriores || document.body.dataset.tela !== 'equipe') return false;
    anteriores = null;
    desenhar();
    window.scrollTo(0, 0);
    return true;
  }
  const emSubtela = () => !!anteriores && document.body.dataset.tela === 'equipe';

  global.FrChefe = { abrir, desligar, reiniciar, voltar, emSubtela };
})(window);
