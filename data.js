/**
 * AnesFlow — Clinical Checklist, Active-Line Presets & Stealth Drug Reference Data
 * 麻酔科医の自分用備忘録として、基本事項を省き抜け漏れしやすい実務に特化
 */

window.ANES_DATA = {
  phases: [
    {
      id: 'intubation',
      shortLabel: '挿管時',
      title: '挿管時の手順',
      subtitle: '導入〜挿管のテンポと忘れやすい切替',
      items: [
        {
          id: 'int-nibp',
          text: 'NIBP間隔を短縮（1〜2分）',
          sub: '導入後の低血圧を早期キャッチ',
          speech: 'NIBP間隔を短縮'
        },
        {
          id: 'int-iv-vaso',
          text: '輸液全開・昇圧薬を手元に確認',
          sub: 'エフェドリン / フェニレフリンすぐ押せる位置に',
          speech: '輸液全開、昇圧薬確認'
        },
        {
          id: 'int-nmba',
          text: '筋弛緩薬 投与（タイマー自動開始）',
          sub: 'チェックで60秒・90秒の音声合図をスタート',
          speech: '筋弛緩投与、タイマー開始',
          action: 'start_nmba',
          badge: '60s/90sタイマー'
        },
        {
          id: 'int-mask',
          text: 'マスク換気感触・枕 / スニッフィング調整',
          sub: '開口・軸合わせを整えてから喉頭展開',
          speech: 'マスク換気、体位調整'
        },
        {
          id: 'int-sevo',
          text: 'セボフルラン（吸入麻酔薬）ON',
          sub: '挿管直後の入れ忘れ最多ポイント',
          speech: 'セボフルラン、オンを確認',
          emphasis: 'attention',
          badge: '忘れやすい'
        },
        {
          id: 'int-remi-off',
          text: 'レミフェンタニル 一時OFF / 減量',
          sub: '挿管〜執刀までの無刺激低血圧を予防（トラッカー連動）',
          speech: 'レミフェンタニル一時オフ、執刀前に再開してください',
          emphasis: 'attention',
          badge: '執刀前までOFF',
          action: 'add_remi_pause'
        }
      ]
    },
    {
      id: 'post_intubation',
      shortLabel: '挿管後',
      title: '挿管後すぐにやること',
      subtitle: 'バタつく直後の抜け漏れ回収 〜 執刀前',
      items: [
        {
          id: 'post-tube',
          text: 'チューブ固定・カフ圧調整',
          sub: '固定長（門歯 cm）を右にメモ可能',
          speech: 'チューブ固定、カフ圧調整',
          inlineInput: 'tubeDepth'
        },
        {
          id: 'post-vent',
          text: '呼吸器設定・新鮮ガス流量下げ・アラーム',
          sub: '換気モード・PEEP・EtCO₂ / 気道内圧アラーム確認',
          speech: '呼吸器設定、流量下げ、アラーム'
        },
        {
          id: 'post-maint',
          text: '麻酔維持の確認（セボ濃度 / TIVA残量）',
          sub: '気化器ダイヤル・シリンジ残量と接続ライン確認',
          speech: '麻酔維持、気化器と残量確認'
        },
        {
          id: 'post-mon',
          text: 'モニター整理（NIBP通常へ・体温・BIS・TOF）',
          sub: 'NIBP 2.5〜5分間隔へ戻す・TOFキャリブレーション',
          speech: 'モニター整理、NIBP間隔戻し'
        },
        {
          id: 'post-protect',
          text: '保護（眼保護・加温ON・体位除圧・フットポンプ）',
          sub: '尺骨/腓骨神経・眼圧迫・加温ブランケット確認',
          speech: '眼保護、加温、除圧、フットポンプ'
        },
        {
          id: 'post-lines',
          text: '処置（胃管・追加ルート・Aライン・抗菌薬）',
          sub: '抗菌薬をつないだら下のボタンでトラッカー登録',
          speech: '胃管、追加ライン、抗菌薬',
          quickAdd: 'abx'
        },
        {
          id: 'post-remi-resume',
          section: '手術開始直前（執刀前）',
          text: '【執刀前】レミフェンタニル再開！',
          sub: '一時OFFにしていた場合は必ず執刀前に再開（チェックでOFF表示解除）',
          speech: '執刀前、レミフェンタニルを再開してください',
          emphasis: 'critical',
          badge: '執刀前マスト',
          action: 'resume_remi'
        },
        {
          id: 'post-go',
          text: '抗菌薬投与確認・執刀GOサイン',
          sub: '執刀30〜60分前投与の整合・タイムアウト完了',
          speech: '抗菌薬と執刀サイン確認'
        }
      ]
    },
    {
      id: 'maintenance',
      shortLabel: '維持中',
      title: '維持中の定期チェック',
      subtitle: '5分ごとのショートスキャンと30分ごとのメンテナンスを分離管理',
      isMaintenance: true,
      shortCycleMinutes: 5,
      longCycleMinutes: 30,
      shortItems: [
        {
          id: 'm5-vitals',
          text: 'バイタル・波形（BP / HR / SpO₂ / EtCO₂）',
          sub: 'トレンドの変化・不整脈・カプノ波形',
          speech: 'バイタル、波形確認'
        },
        {
          id: 'm5-vent',
          text: '気道内圧・換気量・リーク',
          sub: '気腹・体位変化・分泌物による上昇なし',
          speech: '気道内圧、換気量'
        },
        {
          id: 'm5-depth',
          text: '麻酔深度（MAC / BIS）・鎮痛（レミ流量）',
          sub: '術野の刺激強度にレミが合っているか',
          speech: '麻酔深度とレミ流量'
        },
        {
          id: 'm5-field',
          text: '術野の進行状況・出血ペース',
          sub: '次の山場や終了見込みを先読み',
          speech: '術野進行と出血ペース'
        }
      ],
      longItems: [
        {
          id: 'm30-fluid',
          text: '輸液バランス・尿量・出血総量',
          sub: 'IN/OUT・尿量 0.5mL/kg/h 目安・ガーゼカウント',
          speech: '輸液バランス、尿量、出血量'
        },
        {
          id: 'm30-temp',
          text: '体温・加温設定（過加温 / 低体温）',
          sub: '36.0〜37.0℃目安・加温器の温度見直し',
          speech: '体温と加温設定'
        },
        {
          id: 'm30-tof-rem',
          text: '筋弛緩（TOF）・シリンジ / 気化器残量',
          sub: 'レミ・プロポフォール・昇圧薬の交換タイミング予測',
          speech: 'TOFと薬剤残量'
        },
        {
          id: 'm30-pos',
          text: 'チューブ屈曲・回路結露・体位ズレ / 除圧',
          sub: 'ドレープ下の圧迫・顔面/眼の保護状態',
          speech: '回路、チューブ、体位確認'
        },
        {
          id: 'm30-labs',
          text: '血ガス・Hb・血糖のタイミング確認',
          sub: '長時間手術や出血症例での採血時期',
          speech: '血ガス、ヘモグロビン、血糖'
        },
        {
          id: 'm30-active-lines',
          text: '一時接続薬剤・抗菌薬の交換 / 再投与確認',
          sub: '点滴ボトルの空・抗菌薬再投与・外し忘れを一括点検',
          speech: '一時接続薬剤と抗菌薬の確認',
          emphasis: 'attention',
          checkActiveLines: true
        }
      ]
    },
    {
      id: 'pre_end',
      shortLabel: '終了前',
      title: '終わる直前にやること',
      subtitle: '閉創〜覚醒前の仕込み漏れゼロへ',
      items: [
        {
          id: 'end-analgesia',
          text: '術後鎮痛（アセリオ / NSAIDs / オピオイド / IV-PCA）',
          sub: '覚醒時に痛みの谷を作らない仕込み',
          speech: '術後鎮痛の仕込み',
          quickAdd: 'acetaminophen'
        },
        {
          id: 'end-ponv',
          text: 'PONV予防（制吐薬の投与確認）',
          sub: 'オンダンセトロン・デキサメタゾン・ドロペリドール',
          speech: 'PONV予防、制吐薬確認'
        },
        {
          id: 'end-tof-rev',
          text: 'TOF確認・スガマデクス準備',
          sub: '必要量（2 or 4 mg/kg）をすぐ投与できる状態へ',
          speech: 'TOF確認、スガマデクス準備'
        },
        {
          id: 'end-anes-off',
          text: '吸入麻酔OFF / TIVA減量・新鮮ガス流量アップ',
          sub: '洗い出しのタイミング・100%酸素切替準備',
          speech: '麻酔オフ、新鮮ガス流量アップ'
        },
        {
          id: 'end-flush',
          text: 'ラインフラッシュ・一時接続薬剤の確認',
          sub: 'レミ / 筋弛緩のルート内残存フラッシュ・抗菌薬等の外し忘れゼロ',
          speech: 'ラインフラッシュと一時接続薬剤の確認',
          emphasis: 'critical',
          badge: 'フラッシュ忘れ注意',
          checkActiveLines: true
        },
        {
          id: 'end-suction',
          text: 'NIBP間隔短縮・口腔/気管吸引・胃管抜去の要否',
          sub: '覚醒時の血圧変動チェック・バイトブロック準備',
          speech: 'NIBP短縮、吸引、胃管確認'
        },
        {
          id: 'end-bed',
          text: '加温OFF・ベッド / 酸素マスク手配',
          sub: '抜管後すぐ移乗できるよう周辺整理',
          speech: '加温オフ、ベッドと酸素マスク手配'
        }
      ]
    },
    {
      id: 'post_extubation',
      shortLabel: '抜管後',
      title: '抜管後のチェック',
      subtitle: '一息ついたときの見落とし防止',
      items: [
        {
          id: 'ext-airway',
          text: '上気道開通（いびき・陥没・stridorなし）・SpO₂ / O₂流量',
          sub: '換気量・呼吸パターン・酸素マスク密着確認',
          speech: '上気道開通と酸素流量'
        },
        {
          id: 'ext-neuro',
          text: '意識・従命・疼痛（NRS）・悪心嘔吐・シバリング',
          sub: '追加鎮痛や制吐薬の必要性を判断',
          speech: '意識、痛み、悪心、シバリング'
        },
        {
          id: 'ext-limbs',
          text: '四肢の動き・しびれ（体位性神経障害チェック）',
          sub: '特に砕石位・腹臥位・側臥位・長時間手術後',
          speech: '四肢の動きとしびれ確認'
        },
        {
          id: 'ext-lines',
          text: 'ライン・ドレーン整理（Aライン止血・クランプ解除）',
          sub: '不要ルート抜去・圧迫止血確認・ドレーン開通確認',
          speech: 'ラインとドレーン整理'
        },
        {
          id: 'ext-handoff',
          text: '術後指示・申し送り確認（最終鎮痛・抗菌薬時刻）',
          sub: 'タイムラインログから投与時刻をそのまま転記可能',
          speech: '術後指示と申し送り確認'
        }
      ]
    }
  ],

  linePresets: [
    {
      id: 'cez',
      name: '抗菌薬 CEZ',
      category: 'abx',
      mode: 'abx_two_stage',
      infuseMin: 20,
      redoseMin: 180,
      note: '20分で終了確認 → 3時間後に再投与'
    },
    {
      id: 'cmz',
      name: '抗菌薬 CMZ',
      category: 'abx',
      mode: 'abx_two_stage',
      infuseMin: 20,
      redoseMin: 180,
      note: '20分で終了確認 → 3時間後に再投与'
    },
    {
      id: 'sbt_abpc',
      name: '抗菌薬 SBT/ABPC',
      category: 'abx',
      mode: 'abx_two_stage',
      infuseMin: 20,
      redoseMin: 120,
      note: '20分で終了確認 → 2時間後に再投与'
    },
    {
      id: 'remi_pause',
      name: 'レミ一時OFF中',
      category: 'state',
      mode: 'countup',
      warnMin: 12,
      note: '執刀前に再開忘れ注意'
    },
    {
      id: 'acetaminophen',
      name: 'アセトアミノフェン',
      category: 'drip',
      mode: 'countdown',
      infuseMin: 15,
      note: '15分点滴・終了後外し忘れ確認'
    },
    {
      id: 'txa',
      name: 'トラネキサム酸',
      category: 'drip',
      mode: 'countdown',
      infuseMin: 15,
      note: '15分点滴・終了確認'
    },
    {
      id: 'vaso',
      name: '昇圧薬 持続中',
      category: 'infusion',
      mode: 'countdown',
      infuseMin: 45,
      note: '45分ごとに残量・継続要否確認'
    },
    {
      id: 'rbc',
      name: '輸血（RCC等）',
      category: 'drip',
      mode: 'countdown',
      infuseMin: 30,
      note: '30分ごとに速度・副反応・空バッグ確認'
    }
  ],

  handoverSections: [
    {
      id: 'preop',
      shortLabel: '術前評価',
      title: '術前評価のポイント',
      items: [
        { id: 'ho-preop-1', text: '患者の疾患と予定手術術式', speech: '患者の疾患と予定手術術式' },
        { id: 'ho-preop-2', text: '病歴上の重大な疾患と重症度', speech: '病歴上の重大な疾患と重症度' },
        { id: 'ho-preop-3', text: 'アレルギー', speech: 'アレルギー' },
        { id: 'ho-preop-4', text: '服用薬', speech: '服用薬' },
        { id: 'ho-preop-5', text: '術前検査の異常値', speech: '術前検査の異常値' }
      ]
    },
    {
      id: 'anes',
      shortLabel: '麻酔関連',
      title: '麻酔関連事項',
      items: [
        { id: 'ho-anes-1', text: '気道確保法および問題点', speech: '気道確保法および問題点', showTubeDepth: true },
        { id: 'ho-anes-2', text: '麻酔法と使用薬', speech: '麻酔法と使用薬' },
        { id: 'ho-anes-3', text: '麻酔薬などへの反応', speech: '麻酔薬などへの反応' },
        {
          id: 'ho-anes-4',
          text: '麻酔薬、オピオイド、筋弛緩薬の次回投与時期と量',
          speech: '麻酔薬、オピオイド、筋弛緩薬の次回投与時期と量',
          checkActiveLines: true
        },
        { id: 'ho-anes-5', text: '人工呼吸器の設定', speech: '人工呼吸器の設定' },
        { id: 'ho-anes-6', text: '術中バイタルサイン', speech: '術中バイタルサイン' },
        { id: 'ho-anes-7', text: '術中検査所見', speech: '術中検査所見' }
      ]
    },
    {
      id: 'fluid',
      shortLabel: '体液',
      title: '体液バランス',
      items: [
        { id: 'ho-fluid-1', text: 'これまでの推定出血量と今後の出血量予想', speech: 'これまでの推定出血量と今後の出血量予想' },
        { id: 'ho-fluid-2', text: '輸血量と輸血用血液の準備状態', speech: '輸血量と輸血用血液の準備状態' },
        { id: 'ho-fluid-3', text: '輸液量', speech: '輸液量' },
        { id: 'ho-fluid-4', text: '尿量：総量、過去1〜2時間の尿量', speech: '尿量、総量と過去1から2時間の尿量' }
      ]
    },
    {
      id: 'postop',
      shortLabel: '術後管理',
      title: '術後管理',
      items: [
        {
          id: 'ho-postop-1',
          text: '術後鎮痛法（具体的に）：術中に投与すべき薬物、IV-PCAや硬膜外腔投与薬物の組成',
          speech: '術後鎮痛法、術中投与薬物、IV-PCAや硬膜外の組成'
        },
        { id: 'ho-postop-2', text: '術後気道管理方針', speech: '術後気道管理方針' },
        { id: 'ho-postop-3', text: '術後管理場所（PACUか、ICUか）', speech: '術後管理場所、PACUかICUか' },
        { id: 'ho-postop-4', text: '術後に予測される問題点', speech: '術後に予測される問題点' }
      ]
    },
    {
      id: 'visual',
      shortLabel: '目で確認',
      title: '目で見て確認',
      isVisual: true,
      items: [
        {
          id: 'ho-vis-1',
          text: '実際の気管挿管や声門上器具の固定状況',
          speech: '実際の気管挿管や声門上器具の固定状況',
          emphasis: 'attention',
          showTubeDepth: true
        },
        {
          id: 'ho-vis-2',
          text: '静脈路の挿入部位',
          speech: '静脈路の挿入部位',
          emphasis: 'attention'
        },
        {
          id: 'ho-vis-3',
          text: '動脈カテーテルの挿入部位や動脈圧波形、採血可能かなどのチェック',
          speech: '動脈カテーテルの挿入部位、波形、採血可能かチェック',
          emphasis: 'attention'
        },
        {
          id: 'ho-vis-4',
          text: '人工呼吸器のセッティングと人工呼吸器の作動、呼吸パラメータ',
          speech: '人工呼吸器のセッティング、作動、呼吸パラメータ',
          emphasis: 'attention'
        },
        {
          id: 'ho-vis-5',
          text: '薬物の確認：1つずつラベルや濃度も含めて確認、薬物への患者の反応',
          speech: '薬物の確認、ラベルと濃度を1つずつ確認',
          emphasis: 'attention',
          checkActiveLines: true
        },
        {
          id: 'ho-vis-6',
          text: 'シリンジポンプの作動状況、薬液残量',
          speech: 'シリンジポンプの作動状況と薬液残量',
          emphasis: 'attention'
        },
        {
          id: 'ho-vis-7',
          text: '交代直前に患者のバイタルサインを再確認',
          speech: '交代直前に患者のバイタルサインを再確認',
          emphasis: 'critical',
          badge: '交代直前'
        }
      ]
    }
  ]
};

