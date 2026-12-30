/** One file the speech engine needs, and the check that it is the right one. */
export interface SpeechFile {
  name: string;
  bytes: number;
  sha256: string;
}
export interface SpeechModel extends SpeechFile {
  /** The languages Trace offers from it: the usual code, and the name this model has for it. */
  languages: Record<string, string>;
}

/**
 * Where the files come from: tinyasr (https://github.com/dkaraush/tinyasr), Apache-2.0, at one commit. The engine in
 * apps/web/src/speech/vendor is built from the same commit; change the two together.
 */
export const COMMIT = 'c2e03f26442ab2e4b9e14c3919a85eede2f86d84';
export const SOURCE = `https://raw.githubusercontent.com/dkaraush/tinyasr/${COMMIT}/models`;

/** Tells speech from silence, for every language. */
export const VAD: SpeechFile = { name: 'silero_vad.onnx.gz', bytes: 1936861, sha256: '4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13' };

export const MODELS: SpeechModel[] = [
  { name: 'am.tzf.gz', bytes: 36730123, sha256: '51a75b6df8bdc1b1d220015c5a9849499dfe63b8e1c59b7e9d4fa5777f6bb827', languages: { am: 'am' } },
  { name: 'ar.tzf.gz', bytes: 31288207, sha256: '5fe1ead077de58c3ad899b9ca8f25bf64797872ca8f8a380d41a8ed927e8cbb4', languages: { ar: 'ar' } },
  { name: 'be.tzf.gz', bytes: 36771925, sha256: '550c75a2e67f7d9a8f9a294a30d174ea3d4e6823035ce7905581f034c406f744', languages: { be: 'be' } },
  { name: 'bg-sr-hr-bs-sl-mk.tzf.gz', bytes: 36792926, sha256: '633afa5ce0d5f8395bf340c40d74135e8c688e9039d7a29b2f3793ceb1fe55a9', languages: { bg: 'bg', sr: 'sr', 'sr-Latn': 'sr_latn', hr: 'hr', bs: 'bs', sl: 'sl', mk: 'mk' } },
  { name: 'bn.tzf.gz', bytes: 35834382, sha256: 'acf676cdf33b97072f83224a5af7af105f1a4d86d7e448b6a4afc5d387cba791', languages: { bn: 'bn' } },
  { name: 'el.tzf.gz', bytes: 35845004, sha256: 'd3f8672c1908d2bcc34c92ee33b32ea89deea0c0e94559b923d5b4a7f3cc2361', languages: { el: 'el' } },
  { name: 'en-es-it-pt.tzf.gz', bytes: 32201841, sha256: '7f2dcfcf16abd076769291aff538afa48ae08697c1ec69b90c7b9896f28b2e20', languages: { es: 'es', it: 'it', pt: 'pt' } },
  { name: 'en-km.tzf.gz', bytes: 30127841, sha256: '3c967ecf85208ef859f8610084df306b844f01a82f072aeda1413f960774d590', languages: { km: 'km' } },
  { name: 'en-ru-uk.tzf.gz', bytes: 33400935, sha256: '5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53', languages: { en: 'en', ru: 'ru', uk: 'uk' } },
  { name: 'fa.tzf.gz', bytes: 35815700, sha256: 'aaec798b1752cac92070a21f76ade1eb5773d118990345006f92891978a81514', languages: { fa: 'fa' } },
  { name: 'fr-de.tzf.gz', bytes: 32274593, sha256: 'bad824503ae2250abab9004e36e863746e540209e01200a2294314e185a6b226', languages: { fr: 'fr', de: 'de' } },
  { name: 'gu-bn-pa-si-or-as.tzf.gz', bytes: 38290793, sha256: '5199fb8981ed019731d7baa1b078043607814b9c10ee76f0ef741a4583d9c83d', languages: { gu: 'gu', pa: 'pa', si: 'si', or: 'or', as: 'as' } },
  { name: 'he.tzf.gz', bytes: 37799563, sha256: 'dcda824d137c690816796803af6dfccaab82beb3a1d9387e446803b12aa2d365', languages: { he: 'he' } },
  { name: 'hi-mr-ur.tzf.gz', bytes: 31845599, sha256: '5f537351717b1770462a9d5b5c073e02a8f861b7610afcf517f7b7127cff3840', languages: { hi: 'hi', mr: 'mr', ur: 'ur' } },
  { name: 'hu-fi-et.tzf.gz', bytes: 37774766, sha256: '1a9748a89206e1dd0d34111d36e9c26e6ce81118da9258287601adcaaebca353', languages: { hu: 'hu', fi: 'fi', et: 'et' } },
  { name: 'id-ms.tzf.gz', bytes: 31307751, sha256: '6182c427226c7ac59e92690fb86cde8414eba8ecb41af1d048bfb19d0e552756', languages: { id: 'id', ms: 'ms' } },
  { name: 'ja.tzf.gz', bytes: 38764152, sha256: 'a45ae9ceefd835f445129186d305162ee40a2c7603b2c8bd762e4a51cbb303d7', languages: { ja: 'ja' } },
  { name: 'ka-hy.tzf.gz', bytes: 36813389, sha256: '28977ea8f4dae34968e1bc8f717dc8c34773fdbad97e5991c4fa369e22e5d73b', languages: { ka: 'ka', hy: 'hy' } },
  { name: 'kk-ky.tzf.gz', bytes: 37766871, sha256: '8cebf29c2f128fbbeed46a93681f47303dc80d0418a723671ba56fe2c2da1f06', languages: { kk: 'kk', ky: 'ky' } },
  { name: 'ko.tzf.gz', bytes: 37771646, sha256: '90628502ceb88b0d06f7d47a0d01f2a2c5be7ff5df940050c8a58837396a24f0', languages: { ko: 'ko' } },
  { name: 'ku.tzf.gz', bytes: 36787172, sha256: '9036cad19914bbdef6e57e75632c397bfea8a38fa2c247ac07098deb73e4b04a', languages: { kmr: 'ku-Kurmanji', ckb: 'ku-Sorani' } },
  { name: 'lt-lv.tzf.gz', bytes: 36807639, sha256: '908d833e27a77289c20ff114b9567e45836d33eb7b79af037df649906b7d6991', languages: { lt: 'lt', lv: 'lv' } },
  { name: 'mn.tzf.gz', bytes: 36715471, sha256: '4ad0c074a4996f2e7de27a96504b5967fb53dc218b1c701c7c7b34d87f50f295', languages: { mn: 'mn' } },
  { name: 'my.tzf.gz', bytes: 35838550, sha256: 'd0deec7b8c745e5f66424c3b98e745d300b0c5f881372a040216dfcbdffda7ce', languages: { my: 'my' } },
  { name: 'nl-sv-no-da-is-af.tzf.gz', bytes: 38278216, sha256: 'f3953e13b986071c11fc333ae6d9ca973fc0a67e9364fb5203e4ac7082e8d234', languages: { nl: 'nl', sv: 'sv', nb: 'no-Bokmål', nn: 'no-Nynorsk', da: 'da', is: 'is', af: 'af' } },
  { name: 'pl-cs-sk.tzf.gz', bytes: 31813790, sha256: '571550b959e5214de3d8426db75cf108eda63bb532795200c32f0838fbb91849', languages: { pl: 'pl', cs: 'cs', sk: 'sk' } },
  { name: 'ro-sq.tzf.gz', bytes: 36809390, sha256: '3ded1e7a2330cf38ebabbf1521d90f91ab6f3c32fbf01be009910fc190546d91', languages: { ro: 'ro', sq: 'sq' } },
  { name: 'ta-te-kn-ml.tzf.gz', bytes: 38749394, sha256: '650a602c38c3472f0edc7aed79419fa059dc1b8887dc2e49e2333503add04853', languages: { ta: 'ta', te: 'te', kn: 'kn', ml: 'ml' } },
  { name: 'tg.tzf.gz', bytes: 36742404, sha256: '33eaf337b15c98673606e8865be06aa5847c329aed16fd623ac80cdf46592785', languages: { tg: 'tg' } },
  { name: 'th-lo.tzf.gz', bytes: 36804890, sha256: 'eb8454822468b5d6b84846cd51ad92b1714278d435cefb818f8b43de68916e5c', languages: { th: 'th', lo: 'lo' } },
  { name: 'tk.tzf.gz', bytes: 36778359, sha256: '17c8a03f92f6a80f3d20536fea81b685b8fe801f7b2226c767cf0f27fb27c967', languages: { tk: 'tk' } },
  { name: 'tr-az.tzf.gz', bytes: 31313514, sha256: '84120b4649fa4d0d44888ef149d03cac9e4cdfd895d3dd17739f07cc63c85f67', languages: { tr: 'tr', az: 'az' } },
  { name: 'tt-ba.tzf.gz', bytes: 37754690, sha256: 'ef115fb5378a2dfed47504c39383fb64a57561fdc417044e1732a2959b7feb7c', languages: { tt: 'tt', ba: 'ba' } },
  { name: 'uz.tzf.gz', bytes: 34192850, sha256: '525696fb30a35ca5adb5615faec55553f451b9c2aa5401b33fa15bec2ae833b6', languages: { 'uz-Latn': 'uz-Latn', 'uz-Cyrl': 'uz-Cyrl' } },
  { name: 'vi.tzf.gz', bytes: 36794081, sha256: '3181dd5e2382c447fb09e204b90dd43f5cf93d44dab32ee20bb2b162cee139bb', languages: { vi: 'vi' } },
  { name: 'yue.tzf.gz', bytes: 39728127, sha256: '8e7cce5aed5c546930259bb7f0eb5073b72194c2a403775b5b30e00c32fec29e', languages: { yue: 'yue' } },
  { name: 'zh.tzf.gz', bytes: 37248441, sha256: '5c381dab6ed388ac485c957835e3fe0d67edaebf00c98163b0666dabab478eea', languages: { 'zh-Hans': 'zh-Hans', 'zh-Hant': 'zh-Hant' } },
];

export const fileNamed = (name: string): SpeechFile | undefined => [VAD, ...MODELS].find((f) => f.name === name);
