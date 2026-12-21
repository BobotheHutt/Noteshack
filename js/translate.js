/* Noteshack — translation, on this computer.

   Two engines on this computer, with which the text never leaves it:
   - Noteshack's own: Firefox's translation engine (Bergamot, vendor/bergamot)
     with Mozilla's models. A model is downloaded from files.noteshack.org the
     first time a pair of languages is used, checked against its fingerprint,
     and kept in this browser for next time. English is the bridge between two
     other languages (Spanish → English → French). Keeps the formatting inside
     a paragraph (bold, links…).
   - The browser's own, where there is one (Chrome's built-in translator):
     more languages, but plain text, so formatting inside a paragraph is lost.
   And one online, only when chosen: Noteshack's own service on Cloudflare
   (worker/index.js, api.noteshack.org), Meta's M2M-100 model by Workers AI,
   for 53 languages. The text is sent there and translated; nothing is kept
   (only how much each visitor has used today, under a code, until midnight UTC).
   Plain text, like the browser's.

   NpTranslate.ours(from, to)          Noteshack's engine can do it
   NpTranslate.keepsFormatting(from, to)  and keeps bold, links… doing it
   NpTranslate.throughEnglish(from, to)   and goes through English (twice the work)
   NpTranslate.browser(from, to)       Promise: 'available' | 'downloadable' | null
   NpTranslate.toDownload(from, to)    Promise: bytes still to download for ours
   NpTranslate.online(from, to)        the online service can do it
   NpTranslate.open(from, to, engine, onProgress)
                                       Promise<a translator, for translate() below>
   NpTranslate.document(html, t, opts) Promise<{ html, originals }>: each
                                       paragraph translated and marked
                                       data-np-tr="n", its original in originals[n]
   NpTranslate.unit(html, t, keep)     Promise<html>: one paragraph's contents

   opts.keep / keep: words and names to leave as they are. */
(function () {
  'use strict';
  const _ = NpI18n.t; // the app's own language (js/i18n.js)

  const HOST = 'https://files.noteshack.org/translate/v1/';
  const KEEP = 'np-translate-v1'; // the downloaded models (Cache Storage)
  // pair → its files: [name, bytes, SHA-256 of the file as downloaded (gzip)]
  // (tools/translation-models.py prints this table)
  const MODELS = {
    'en-es': { model: ['model.enes.intgemm.alphas.bin.gz', 22698792, 'fe4025fde24a4d5f80533cfb7acd53d0eb7f194dfc2d8f427f0d4563cfb6ac06'], lex: ['lex.50.50.enes.s2t.bin.gz', 2265250, '37a067966f28ff0ba430fddb7412bc5b07afa2cd2fd5a46d9ad74045a1a06380'], vocab: ['vocab.enes.spm.gz', 409312, 'ae2760c04bc6eb5362b16e5c2f145c376bb04bac421c33ba3c0766805e6f03b3'] },
    'es-en': { model: ['model.esen.intgemm.alphas.bin.gz', 23288494, '54247f1e057180bca1d404dfd5c12836f65bc96cef7af98e59e55acb8bd093b1'], lex: ['lex.50.50.esen.s2t.bin.gz', 2543246, '3d7856bfa3b12804bdc80f12fd828fd9062c462113ab73fbf87c5c3b68420813'], vocab: ['vocab.esen.spm.gz', 409312, '1658b529b8858cf2e1e8cef2c4e2d69654d77b5f714ac52205864b336dfeb3ee'] },
    'en-fr': { model: ['model.enfr.intgemm.alphas.bin.gz', 23045432, '22cdaf3dc9a1da6e5818b5576737182467f3cd97e6fd6f94e4273eb7b56d1e3f'], lex: ['lex.50.50.enfr.s2t.bin.gz', 2297334, '055987f0b585b61c4914fb4469e2392fda0b25d3f7784275974f920e7b631997'], vocab: ['vocab.enfr.spm.gz', 409706, '5dcadaad8191fb4eb7677bce07098a20221dec95976a4db796f3a17cc82b4541'] },
    'fr-en': { model: ['model.fren.intgemm.alphas.bin.gz', 23175075, '06b1eeedd3944260d00a393d12ec7192490c5b7c930b97212faf4d5f5c90a2ee'], lex: ['lex.50.50.fren.s2t.bin.gz', 2649934, '395aa7767220e1bcfc085f2b2787ff98005d0075e55451f1e0832885e3d9642a'], vocab: ['vocab.fren.spm.gz', 409706, '8d15b219ffd32327b4cabf0d94a05a4fecb8923a4f386badbcbe5e86ede453a7'] },
    'en-de': { model: ['model.ende.intgemm.alphas.bin.gz', 22992073, 'e3a74458faba3ab2752ed8355c5e3979f13395279c8fc1bd3f54a3c2316e4975'], lex: ['lex.50.50.ende.s2t.bin.gz', 2314750, '0370d79cda6fed5dfa8f9b2a0009459bd2766893825bb5b8b5114169d18da6c4'], vocab: ['vocab.ende.spm.gz', 413879, '3b2ddbfac73f994f151a8994447d6b3d41ab0d3435da56f79c233f34d03e45c2'] },
    'de-en': { model: ['model.deen.intgemm.alphas.bin.gz', 22403755, '38b245bcfc23f6d61fd98a187436ea1320a38f41896df411b103df3e83f51681'], lex: ['lex.50.50.deen.s2t.bin.gz', 2626658, '231e9caf62e0e867775d5f4c1f4cfae21e37c70d9bf2bd628fa468aeeb2ba869'], vocab: ['vocab.deen.spm.gz', 413879, '88dcd7fdbf20dc60837ce837244d0d55b20f7079f2cbd2ba8e63530632028310'] },
    'en-pt': { model: ['model.enpt.intgemm.alphas.bin.gz', 23340019, 'afb5ae08a2e40b622cd191584cca1df00721fea43de85cec74191fc180370f08'], lex: ['lex.50.50.enpt.s2t.bin.gz', 2117608, '265cff4ca31d3fc95628181de98cf668868b44903d69680284dc456aa4191545'], vocab: ['vocab.enpt.spm.gz', 408686, 'c2fbaf26f10563c77fa95cca465ad3666f61dd08bfaef5bb170abd582901f389'] },
    'pt-en': { model: ['model.pten.intgemm.alphas.bin.gz', 22700409, 'f2d2bb46d452cef561d35504bd198fa6c6ffc47187ee987406a2ac05d9c3935f'], lex: ['lex.50.50.pten.s2t.bin.gz', 2487847, 'b31185389533a97177cbf68ea756b78bfbaa24d31a865d72c6ed203fa414b2f6'], vocab: ['vocab.pten.spm.gz', 408686, '28c9eb4fb13f8eb661f6bb098560a1bf368d25ff890275028ea9d4f3f97b0416'] },
    'en-it': { model: ['model.enit.intgemm.alphas.bin.gz', 23892889, 'cfff470e9f29e27132723589a8bc985648f92773410e5f6fc43293d9e19f97f1'], lex: ['lex.50.50.enit.s2t.bin.gz', 2209348, 'cd7ef06c0b872c15286a9796f105eb62693f14665490546ac70ce1c6c8f16d47'], vocab: ['vocab.enit.spm.gz', 407598, '8f99a6f493bf7e1a03fbba19928d7dc7bf9a1b7938238467f3e80a58c0d50485'] },
    'it-en': { model: ['model.iten.intgemm.alphas.bin.gz', 23301774, '0bc7221c2730723ac4477e8aa1d1d5bd0b9c3450cb8d006a6f86fe5da9129c27'], lex: ['lex.50.50.iten.s2t.bin.gz', 2532929, '504877085b31edfa3d31a1918a9a42c20fcbf85ff018caf46c54641db5538e62'], vocab: ['vocab.iten.spm.gz', 407598, 'df05fae498f519a828eb388cd08ec1b7205a8bcaf2405a5feb9f5e30c49a0977'] },
    'en-nl': { model: ['model.ennl.intgemm.alphas.bin.gz', 23386633, 'a1ab24477ca1289e123e9a2817434f99b47b9b5e461ec65ad273f3dd394814a2'], lex: ['lex.50.50.ennl.s2t.bin.gz', 2155034, 'b95c612e69270142c352589b4082b936810ec02ab7842c2a573bab6441709d06'], vocab: ['vocab.ennl.spm.gz', 410222, '0b12be4ccd0ee5182ad7e8ecd3254eece806ae183bece90fa625ceae7c851f80'] },
    'nl-en': { model: ['model.nlen.intgemm.alphas.bin.gz', 22647743, 'ed02d0f965fa78335a7ef326337267c04c5c444a7261ab4cdeb82fcfbb67d617'], lex: ['lex.50.50.nlen.s2t.bin.gz', 2616098, 'ddc7811550e820a081353556f5b5bfdc907251a20850e945bfc887bcd28f8c56'], vocab: ['vocab.nlen.spm.gz', 410222, '12c2bb8bf4d7b39cba7dc1b3eb16232ea29f1325e963eb9a29d7cc886c306599'] },
    'en-pl': { model: ['model.enpl.intgemm.alphas.bin.gz', 22577447, '80b549e5f4d1d1db3f66f850c71683c9449a259e6eac2abe3b8f04f0781088ed'], lex: ['lex.50.50.enpl.s2t.bin.gz', 1874327, '6e7cbf38d9298877d9631a33a7bd3608326ba169be9a0fe9c7b2ee0c6c7e6d59'], vocab: ['vocab.enpl.spm.gz', 413194, '13b8f1dc8bf7a29d052008d78aa4429b1311f8fd0fcb63c5490fe1714b00606c'] },
    'pl-en': { model: ['model.plen.intgemm.alphas.bin.gz', 22630393, '7f37aa5e065581c02fbd5fd4f3862a714944e223055edafe23095a68f3a49a76'], lex: ['lex.50.50.plen.s2t.bin.gz', 2489764, '7ad8ce0f56b7537a82e7e522a48ea440395a909c547621934cf70daa1c543c36'], vocab: ['vocab.plen.spm.gz', 413194, '90f3d5a707eb8b221ab4139de6146e4741ab3196fbadf4562b03d727a0f8b822'] },
    'en-sv': { model: ['model.ensv.intgemm.alphas.bin.gz', 12775086, 'f2fee438e0770428c06a4fa1e938175bf7c37f3a288313c317853b646437eb81'], lex: ['lex.50.50.ensv.s2t.bin.gz', 1921270, '0480c83e15f1d2dcee68873eee5fb66c2912884ab2757ff201e6b6ab9be38ed7'], vocab: ['vocab.ensv.spm.gz', 398384, '534e7f952f6bb97903301332836bab5d76cbc965592a9f1af77ace05e84e2edf'] },
    'sv-en': { model: ['model.sven.intgemm.alphas.bin.gz', 12847259, '5a5351596bc22c517908628924ac63bec5f81e7225c62bf6e42bb7c66cb41987'], lex: ['lex.50.50.sven.s2t.bin.gz', 2165215, 'aedabe4633446cf85b3e2ecc4139b88efed4c5a39b41d2f0d0bb99494c6b950c'], vocab: ['vocab.sven.spm.gz', 397625, '75c1784afa8d4b94d2f6ce064fb2facc2044c3cedfc0fbe25acd85f32b06589e'] },
    'en-da': { model: ['model.enda.intgemm.alphas.bin.gz', 12723889, '5afaea5545cfc759ad1d2c320d17606e95efcfb0c6e4d9019903ee4c00b8091f'], lex: ['lex.50.50.enda.s2t.bin.gz', 1582768, 'c3d79a2ba450f92ec7cb4f38a39d7b3e157417f6fb60d060fa6f3f2c05d31de9'], vocab: ['vocab.enda.spm.gz', 398818, '2d9ff33c0adfc4a137ba0cc51f64e7886ae92dbd53fd718cce30fb6ec9aa33c2'] },
    'da-en': { model: ['model.daen.intgemm.alphas.bin.gz', 12525769, '483abf1ae01a79f3231f22b5c0aa44b8696fa0d5527801c7588a07ae2700836e'], lex: ['lex.50.50.daen.s2t.bin.gz', 2170970, 'ab1656c067409541b3bdffd2878f3201ba51de70a42520da870de687ed37c0b8'], vocab: ['vocab.daen.spm.gz', 399344, 'b0055ebdf5291b666c33f15ef41abba6820c09703fff7f6b1fc2726fa10ede73'] },
    'en-nb': { model: ['model.ennb.intgemm.alphas.bin.gz', 12713727, 'c543860054818a8a5f6bf0fa782c9c538658b35bcb01bf0f56f7f880e25f6b7e'], lex: ['lex.50.50.ennb.s2t.bin.gz', 2193397, '167cf6486244d0058495f7705ceda5635a2c58a605c4ad39357622080cf4e93d'], vocab: ['vocab.ennb.spm.gz', 409037, '76e2cc7654d8282a8dc5b139a78d047aa2e71563cf671bd15f4dfc9bfdf75dad'] },
    'nb-en': { model: ['model.nben.intgemm.alphas.bin.gz', 13193689, '61d94f5f3a514f6b54fa488f0de97ca8edea40509eab8bbfd3f25ba565353874'], lex: ['lex.50.50.nben.s2t.bin.gz', 2308582, '0b80d2283d85c453f02e5ec63488359247f3e47669ff2a5d01c9bebf54df20eb'], vocab: ['vocab.nben.spm.gz', 409135, '0801a124577a9f303084ac70c25513bbecf9e478d81493b97c0a8186a769e196'] },
    'en-fi': { model: ['model.enfi.intgemm.alphas.bin.gz', 22580027, 'e75f0b5e86b03273ac1cca68184544913a0ff6483d6f9a01defd19bf973e49cf'], lex: ['lex.50.50.enfi.s2t.bin.gz', 1875557, 'c6b670273bdac5e96c78a2dd50c70a3b93bde60af6ead06ffb9f852c9e44c023'], vocab: ['vocab.enfi.spm.gz', 414280, '607524d7b6b8460d823c6b0e90a6593be682bc334a6f9c2c0f0d3767be66bdf9'] },
    'fi-en': { model: ['model.fien.intgemm.alphas.bin.gz', 22935246, '76a66ef31861fa6d3abf55f960165cb6b3dbffad8fc6371e1965dd4ec33a7bf5'], lex: ['lex.50.50.fien.s2t.bin.gz', 2580517, 'cfc9a2b2feeb41593e23291962bf274ba4d5400f395cbcfa1ed1c5b6eaa098a7'], vocab: ['vocab.fien.spm.gz', 414280, '520424fc428c6465d64a9d48c0d14cc7bc6565a172bf9edf9220f6c62219e479'] },
    'en-cs': { model: ['model.encs.intgemm.alphas.bin.gz', 23192301, '363519c1560786f8c9c85737431ec61c770623b1ee99dff7b154019ab202d8d9'], lex: ['lex.50.50.encs.s2t.bin.gz', 1896925, 'e5e54ed7488b5beafef1947788534b6e3919ebe658d0a432ef00962bac1769ff'], vocab: ['vocab.encs.spm.gz', 412691, '842c1396415257eb864d1ce4722eece82f024a23ecdc4e1be5defcdf6b6d2c0e'] },
    'cs-en': { model: ['model.csen.intgemm.alphas.bin.gz', 22830296, 'b3a43eedf9ed1dc250ea44aaea3740c9e032a606eaae0e80ae5702f418b056f3'], lex: ['lex.50.50.csen.s2t.bin.gz', 2493702, 'ab2d7fdd47fab92bf27b80cdb32d5ec6820f784127e7c0d080ffe8005a6b58cc'], vocab: ['vocab.csen.spm.gz', 412691, '6c35be6ead9eddbc2c2bda2a059c9cb91690314c15139b347d8e1f79a318f973'] },
    'en-sk': { model: ['model.ensk.intgemm.alphas.bin.gz', 22902983, '71cec9a790bb24e673d47f41f2778491f5a84d00663fc739f94f50bcf0f49940'], lex: ['lex.50.50.ensk.s2t.bin.gz', 1708788, 'a772fa9a45d574bfedeeb6d92c7e7f8b0a8e765d5f7517cc62f8a847517a29b9'], vocab: ['vocab.ensk.spm.gz', 405652, '8fe4f76b56a8fa4aa48c60433306f536d19805116e104fc8230b3681ee99a8ed'] },
    'sk-en': { model: ['model.sken.intgemm.alphas.bin.gz', 12821519, '5825c97bfc80435071da744ef05444119cac81f6bf80eeecd80098c741a04a4b'], lex: ['lex.50.50.sken.s2t.bin.gz', 2348184, '08fceba612fbf6f833ab188e1f7125c091656cdca2c886c84fca29e3960ddb16'], vocab: ['vocab.sken.spm.gz', 405122, '3954450491e4470532267c6af9ae05fc9dfc1a739c7fbea0dc0ea83cc3e1eba4'] },
    'en-hu': { model: ['model.enhu.intgemm.alphas.bin.gz', 22889950, '3c0d834c5b4542b5af34c2fe97cab15bd13f41192b4b5f1269c43d8376f8d5d8'], lex: ['lex.50.50.enhu.s2t.bin.gz', 1794658, 'b504786f6e25eb788272d07cdaa331f9ff7e15728d272c2420319b2b172cf0ef'], vocab: ['vocab.enhu.spm.gz', 421527, 'a3d762e07561ede58968703ed9dbcb0b281fbb1a58c99160dd2cb1fffa2feb04'] },
    'hu-en': { model: ['model.huen.intgemm.alphas.bin.gz', 22582446, 'd864f7fbac38f7c0e3d9472d5a66776130440f7505126dcbe2238b9ffe897e8f'], lex: ['lex.50.50.huen.s2t.bin.gz', 2433968, '1c3183ac06603c24bc591eb68f96bc8d7398a3e962ae406799b7fee064e2d35d'], vocab: ['vocab.huen.spm.gz', 421716, '60fee5e35a452369e2920f6e2377d0da59df673945137af90040bfd46b3d5f6a'] },
    'en-ro': { model: ['model.enro.intgemm.alphas.bin.gz', 12207487, '3596ee3bc1461c96f28edf200f4235fdfd4e0cb8434fa86ad04762d4a10d7a66'], lex: ['lex.50.50.enro.s2t.bin.gz', 1846074, 'a64099f219a6e4eee89085283ace66e8f0171d43b168ba155dffc2fa4dcdc9b1'], vocab: ['vocab.enro.spm.gz', 397137, '61a75f040f035844ec5d54edf5f80831cd8ad58bfa539a7e707a7f6a5bd25c63'] },
    'ro-en': { model: ['model.roen.intgemm.alphas.bin.gz', 12722200, '217b5a3bf0aed1a2c9c47259159a4ec09fa673bf10049d23fe15902147e66785'], lex: ['lex.50.50.roen.s2t.bin.gz', 2159556, '3b3fdee9bb65fe9053c4a1a5ae2bdfe6a4c251a329bd49b45ea9af8864baf7ea'], vocab: ['vocab.roen.spm.gz', 396717, '0f7ce73533f0c8549d8498c67e2db7502654a462ed81de687ba666dc4cf64706'] },
    'en-hr': { model: ['model.enhr.intgemm.alphas.bin.gz', 22758240, 'fc8c132323b62fa91d2413532444825e727e660bb466fd7fe403d1b391a1afdc'], lex: ['lex.50.50.enhr.s2t.bin.gz', 1713561, '762e3a5f92e10219464e12bdb57bc613aeec61831fe620f614141f16dbc65cf7'], vocab: ['vocab.enhr.spm.gz', 410897, '5f32baf8df8f3203b3e85aa4997fa93e561434f3c1daa85b952e474710617989'] },
    'hbs-en': { model: ['model.hbsen.intgemm.alphas.bin.gz', 22949263, '0d8d96f70543bbe38ade511f50082a4620835f31b571c0d8e7aafb59fa6232c0'], lex: ['lex.50.50.hbsen.s2t.bin.gz', 2578631, 'a6bd3bdd8c979cba468d81c2b51c7ecf7127caf003c81c221d58cc8fed5ffdba'], vocab: ['vocab.hbsen.spm.gz', 410336, '43b9a29ee78dbbd87528eac7a34d7237add158ceab6b95e6584b8c3f7e22414d'] },
    'en-sl': { model: ['model.ensl.intgemm.alphas.bin.gz', 22669559, '851c720e75803a92dae757086345cf5a3cd25740cc9990d08c42b234533d7601'], lex: ['lex.50.50.ensl.s2t.bin.gz', 1741316, 'c7b803feb615b1442e1caf4c3a4d34fd7660dc31ac1088146ad410e338a5391a'], vocab: ['vocab.ensl.spm.gz', 398763, '07d9137c7e54457325d6b5220382b5f184d34903fa99cabc10f7b98869220124'] },
    'sl-en': { model: ['model.slen.intgemm.alphas.bin.gz', 23730414, 'ea4929781045086ea37e689fda03dfb75e77e5abaa10a43ae0f8ea252c248040'], lex: ['lex.50.50.slen.s2t.bin.gz', 2138548, '09724499bd2a9abf5e2869642438adfc4a6e300069d0e0ec8ef18320441b58e6'], vocab: ['vocab.slen.spm.gz', 398535, '2887bddbbd49efc3a26b1e787cb3fe2d343db05ec9f209413bd735e505144105'] },
    'en-et': { model: ['model.enet.intgemm.alphas.bin.gz', 22951751, 'f65765a60a5ad5e0db457ee7aca053bd50fc5653b3d1edf3e3d11282db026580'], lex: ['lex.50.50.enet.s2t.bin.gz', 1865410, '9b1fd077aa1b6f77193caef680dfbfb21a783750d6bc94903c0ae9e83bc8d683'], vocab: ['vocab.enet.spm.gz', 414262, '4fb13bc455726ffb3434a68bd210a83231198c9a62a059debf804821428044c4'] },
    'et-en': { model: ['model.eten.intgemm.alphas.bin.gz', 22785077, '66d74dbc32b4ed8fe867fb466a7c4b8aaf7b13f66e4a8b7180b27b931fcb69b4'], lex: ['lex.50.50.eten.s2t.bin.gz', 2321326, '7e4df142ad4f27d18e3e7f38efb9f39ec1f8c110e6ef7633f6b284f00ecb1337'], vocab: ['vocab.eten.spm.gz', 414262, 'ae1edb16d6c7c7b9591f128038a98c4555ea3dfb9c0abfd80ee3bb4caebf8cae'] },
    'en-lv': { model: ['model.enlv.intgemm.alphas.bin.gz', 23727668, '559b5f51424888b10b1872e7348906e946ac702d62b1ef9872ecb49ea865537d'], lex: ['lex.50.50.enlv.s2t.bin.gz', 1725879, 'f5cdd08a781f95aaa8473c0286d4878a7935aedd591b4ce00abc2a30a5a0c5d9'], vocab: ['vocab.enlv.spm.gz', 407540, '9a76e5785b64445762b1771ba9c15468e20794530e332880a25999362c7c7774'] },
    'lv-en': { model: ['model.lven.intgemm.alphas.bin.gz', 12689153, '81d5f3b41f22c1759ce1398769e7732d8eb59b6056d6c46ad915e6ace05c6e01'], lex: ['lex.50.50.lven.s2t.bin.gz', 2131786, '720f6d513f64275daf17b7a9bf78835a442819fbf2d24ba199a3a1088349cfc0'], vocab: ['vocab.lven.spm.gz', 407237, '8d4e565e5f39f6e0d5033c4b2fdfc5c1e85a5857f28859765f98ced0366a4a8d'] },
    'en-lt': { model: ['model.enlt.intgemm.alphas.bin.gz', 22865642, '5ad6f4e62d3ef8cc63310bcce79c69ea59c2c25bb7b966bcc269ca32dcacc004'], lex: ['lex.50.50.enlt.s2t.bin.gz', 1769752, '50fac179bb99a9cabbe3dea1f7d23df50b8342cad4fe8fe4ba93ad31e36a867b'], vocab: ['vocab.enlt.spm.gz', 403356, 'a337b0ec21968a4dbdb147e755f9b34f59ae438192f7148da607dbae9c839b87'] },
    'lt-en': { model: ['model.lten.intgemm.alphas.bin.gz', 12571257, '88fa4bb09798d0f52d67f4f45a8540fdd4727bc1481cedc153dec4dc70ab892b'], lex: ['lex.50.50.lten.s2t.bin.gz', 2308876, '1851b00216bd8f6bac64223757fd547bb79e0b99b3a032078dab12f5f27a195e'], vocab: ['vocab.lten.spm.gz', 403960, '3be489b994ec61caa9ab9a0bd5cd6d5253daacf45f0cf7dcbc2bb56a8c25391c'] },
    'en-el': { model: ['model.enel.intgemm.alphas.bin.gz', 12808027, 'cfe3af93ed24be241638ff246b716855bfcb7273b7a57c4fb6ac73bbe660479a'], lex: ['lex.50.50.enel.s2t.bin.gz', 1352643, 'e03309c345e05bf23956a9e3d637d65cea1e75f323dbcb958c51cfb58397306a'], vocab: ['vocab.enel.spm.gz', 419275, 'bfbab13d4ff67e08e98e9203ab0d7efd02fa143614b3244da1902baf47793b26'] },
    'el-en': { model: ['model.elen.intgemm.alphas.bin.gz', 12696541, '3a1d8af5cdf9ab4ace92dc988f496eb5d4e5c905834aa254b688c95a0fd5863f'], lex: ['lex.50.50.elen.s2t.bin.gz', 1851246, 'eef43a7471758df2a43f505e5670f3509093ab6a0742a3110d873047cc0913af'], vocab: ['vocab.elen.spm.gz', 419174, '076f2f01f855b08870083c569bd264d22e5bee3c35d30a1d16f7c42ae0bfc50f'] },
    'en-ru': { model: ['model.enru.intgemm.alphas.bin.gz', 21988864, 'e766bc83434f4a9ff4110abe5450043a62cd402c6a7a8bca5e3e4d83b408dcb4'], lex: ['lex.50.50.enru.s2t.bin.gz', 1378563, '9c111984d8207f8dc6b9dd5c17ab4d18042f7c0e34105a09a35909538facc958'], vocab: ['vocab.enru.spm.gz', 419005, '9aa498dce5d27c02ac998c646c51a7475a421500ecdbbd1dff9ff3e77e64b21c'] },
    'ru-en': { model: ['model.ruen.intgemm.alphas.bin.gz', 22805722, '1dc70ffc7dce84d46ad13b8c1908c46f0dfbf4e2ed1daaffb8b8b04315e00aa3'], lex: ['lex.50.50.ruen.s2t.bin.gz', 2139703, '012674431e3a248e5f647e88e254331eca37f661960ea82ceb93dab78850ccd8'], vocab: ['vocab.ruen.spm.gz', 441622, '20f7d8032b12a7c1bba99784fca60ccf1d49e782f3cad8791e8cf0c2063b334c'] },
    'en-uk': { model: ['model.enuk.intgemm.alphas.bin.gz', 22864374, 'a832a434ce97764c285dd9f7c193d0c283b80a61bf93fbafdcb8a6bd02273e12'], lex: ['lex.50.50.enuk.s2t.bin.gz', 1564122, '0c368488f43c5165c341b5112a02e42a1fabcc7bd0103d56262da025a9b3196f'], vocab: ['vocab.enuk.spm.gz', 436850, '3e8e291d2c09f9ef98bace26e8092269807bbdad69f367d9a11b5c7c2cc009bb'] },
    'uk-en': { model: ['model.uken.intgemm.alphas.bin.gz', 12677432, '7cbdd1d664b22e757320ba47f79c7f658d3a581383e1f73868fce83b3fcad3d1'], lex: ['lex.50.50.uken.s2t.bin.gz', 1790588, '86af22d2c43268f87fc5b5ba32485d25defceba5ed38195b27e6c25c44c07ab9'], vocab: ['vocab.uken.spm.gz', 415266, '7dbbba94effd24a118ade251686c0cea991217c29123362b36f56ea5f2de6362'] },
    'en-bg': { model: ['model.enbg.intgemm.alphas.bin.gz', 23432015, 'ae4b41190c7a0ff662fcda88a2c22fb2f0e09a8f9f5bc28632b23236e1d3ac0b'], lex: ['lex.50.50.enbg.s2t.bin.gz', 1548577, '622efe6dd21c6b142d87457be6d045fb18625b14dedc0ce7e875fe9ee3d5d05c'], vocab: ['vocab.enbg.spm.gz', 434940, '6647c72913621a7edbf04923573a7967092f29d3f3b35f570b7edd076e2437c2'] },
    'bg-en': { model: ['model.bgen.intgemm.alphas.bin.gz', 22399269, '7a16f2855a4d046f77deaa16105338bc29ed42d6eebd8a26908ea7e1da60b736'], lex: ['lex.50.50.bgen.s2t.bin.gz', 2187053, '54e5f362ad9d24aa33e928cf388cc7f26269304ae86f862204ae755449cc8e61'], vocab: ['vocab.bgen.spm.gz', 434940, '405926c43e22c5eaaef6316c545dfbcf4017f492366a09b2c029921c6651b05d'] },
    'en-sr': { model: ['model.ensr.intgemm.alphas.bin.gz', 23014587, 'ba59dc385a47f64260a19509e3710d32170abab0f2b89cfa5b74f5a6243ffc4c'], lex: ['lex.50.50.ensr.s2t.bin.gz', 1289317, '70f341b44df4810a74610acc8da8e2ccfb952ae429ce30bcc3eb1cfc88c6f44a'], vocab: ['vocab.ensr.spm.gz', 433623, 'b4b18fbaea393097804f1bd2ea068a43700a5500569ec3499a27a98cd2aac328'] },
    'en-tr': { model: ['model.entr.intgemm.alphas.bin.gz', 13159314, '52d10136b1a4804879989aa9ee146e83ced75aa0ce2d371b4e582473ed6b9020'], lex: ['lex.50.50.entr.s2t.bin.gz', 1546258, 'cf74d4edec0b51affd30a43e6bd2c2274bf4ce7fd54c24fd293db2c5c4bf043d'], vocab: ['vocab.entr.spm.gz', 395473, '01e55973e65a34c5efbdce3968857d4e53998b4bef131c5125a19f8e44d8f87c'] },
    'tr-en': { model: ['model.tren.intgemm.alphas.bin.gz', 12362908, '0939c2d12325a2f80a92d3c3ddaf718510837d03ee59303aa963b179368ec68a'], lex: ['lex.50.50.tren.s2t.bin.gz', 2470683, 'e06304247fc4dfd55fcab21bfc9656a28f81fcf8efb2ccb0a5796b296bfeac1b'], vocab: ['vocab.tren.spm.gz', 409060, 'dfa22c3d15a6bdfb7765edc9e42c77daff8597a9ebe088fe886094ff0baeaef1'] },
    'en-ar': { model: ['model.enar.intgemm.alphas.bin.gz', 22857819, '88e85e33403cda6b1a529f32dc30c0977a4234285d6f8340e0d630da21b176e5'], lex: ['lex.50.50.enar.s2t.bin.gz', 1639219, 'b7466406d7f5e0c493bc65dc7de221aa3e6cd7f95c6fc7dd1e73759520c937ac'], vocab: ['vocab.enar.spm.gz', 418930, '3a4b9e81c0f73ef8ed02c254b3ae99d64f8265afa54a6b838a0870bb4f9d0369'] },
    'ar-en': { model: ['model.aren.intgemm.alphas.bin.gz', 23224456, '31e032a402a8463a1e19c8e355529f73c0732926b22b1eadc8bade39ecc23a80'], lex: ['lex.50.50.aren.s2t.bin.gz', 2259861, '59335a02934f19f5e9bf171de9db8b73b5e95a69dce03a7d2fe6e9e43e3f849e'], vocab: ['vocab.aren.spm.gz', 416700, 'c379c52857c2f0886ae52a255ac770e5992524782ee20bb0966deca079e9595f'] },
    'en-he': { model: ['model.enhe.intgemm.alphas.bin.gz', 12979964, '61a2281fbef3dc440c9e9a8a3c064e34addf4a63fe584b1e523b7ee809b1870e'], lex: ['lex.50.50.enhe.s2t.bin.gz', 1567190, '8dda768bc3a852547dd141e2945cdd9667eb2ffa3837bdb4a917f3f95481897c'], vocab: ['vocab.enhe.spm.gz', 411686, '4eee1f6ed468177c2397976cfaddaa58a61966944a732579957cc27b480b7ab6'] },
    'he-en': { model: ['model.heen.intgemm.alphas.bin.gz', 12999905, '42b8846343a6bda677c20846622bdb9087a84ab37b0b50d90f3e6135b622505f'], lex: ['lex.50.50.heen.s2t.bin.gz', 2232949, '49691f4355a870ad49137100d1559b2e3505b7c4419d47e5261b6e772264c2fc'], vocab: ['vocab.heen.spm.gz', 411769, '780458822f46ab6471bd531223fa87ebd408140f16f3d6d6e3136c0b410bd316'] },
    'en-fa': { model: ['model.enfa.intgemm.alphas.bin.gz', 13058508, '9200d122bb62c7935f9c31a2d84c5503d22c0905d4f9e965743099b7c3748c8b'], lex: ['lex.50.50.enfa.s2t.bin.gz', 1728367, 'a5fc8b6d661f493767954c138c40b336e10aa8d2a1957ecb330face9e2fd36d2'], vocab: ['vocab.enfa.spm.gz', 416223, '9a9961f08f3c015e8b0963d6537d931e0d3829736b9ab9766fcfaabf4f32cab4'] },
    'fa-en': { model: ['model.faen.intgemm.alphas.bin.gz', 13071390, 'b72e5c310d36cc5f92f143f44bd3d5ce645c1ba71668ec016f4a947e39880a2b'], lex: ['lex.50.50.faen.s2t.bin.gz', 1939291, '3ff28e45fbe6ef1742d65f525fda0c0be2255cb04cffdcfb0f9e1c21635dde90'], vocab: ['vocab.faen.spm.gz', 416123, '23252b82bf5299f6e26925b0e40f0f3bf35d51c954e5d4402cc4072c62db6c24'] },
    'en-ur': { model: ['model.enur.intgemm.alphas.bin.gz', 22684591, '6cfe125daa21fcb9b3b602152fd4961ef47e609a9272ef14b788c1be2bd4435d'], lex: ['lex.50.50.enur.s2t.bin.gz', 1498625, '5b41a291b3e8bf5ea216a99c2e47d583427b16f6a3d173fdc1a4ff4b6f46efc8'], vocab: ['vocab.enur.spm.gz', 417745, '7d3a5e2f33c1e6959beadb7e31427046d13f588a7becbcb51f54bc1ea31862a1'] },
    'ur-en': { model: ['model.uren.intgemm.alphas.bin.gz', 22876447, 'dfde841519ac46727898d96db8653d1815144febb89e6ba507d421090939e026'], lex: ['lex.50.50.uren.s2t.bin.gz', 1833159, '77c4db97cbeb355e17048e9bb2fa58fc9da51d426b63c764d28eee28a2aae10c'], vocab: ['vocab.uren.spm.gz', 418061, 'a032fc0676566befe0cd7b1f4d56a52c13a716fd5ebad5f41b49c5e4c3796bc4'] },
    'en-hi': { model: ['model.enhi.intgemm.alphas.bin.gz', 12736263, '751032330fe04b9dd4e1245c4dcf8f58dd6836daa7ed3f3b93be52eb1fca9ba4'], lex: ['lex.50.50.enhi.s2t.bin.gz', 1690062, 'ce5f1dd9d4fb343cb6e0da91e4603e50b673b91ea22b50b959a0dc199d4e9dd9'], vocab: ['vocab.enhi.spm.gz', 430026, 'bb3bf8252b14fa57100beb371824cf51a7281e833a3becec135721fe679ce076'] },
    'hi-en': { model: ['model.hien.intgemm.alphas.bin.gz', 12752013, 'd30d257188bec64fceeb37483a6be8c54f1246583ad4e4f99dda174b630afeb3'], lex: ['lex.50.50.hien.s2t.bin.gz', 2319675, '9647fd7a38db4bafa549f73bf34cabd5a415cd34f3acd7212fced93f163dbd49'], vocab: ['vocab.hien.spm.gz', 430096, '7554161ff543abf09200b4feec83328259b0acb0e58003d834ad43bac47f6124'] },
    'en-bn': { model: ['model.enbn.intgemm.alphas.bin.gz', 12821521, 'df17fb759afe3172d4ea0ded8abbe5b74d945a8acb0cac99e8fd55f92f926d8b'], lex: ['lex.50.50.enbn.s2t.bin.gz', 1607697, '912cd83ad6b07d9df92b073f1bcbd49303c2b2ddba0b4d29d85b66b6f0b67f95'], vocab: ['vocab.enbn.spm.gz', 437373, '96e8b61918f5307f368937ff59f4cfea0bb7eb816e34f81bea6ac09399ee4b30'] },
    'bn-en': { model: ['model.bnen.intgemm.alphas.bin.gz', 12665857, '1a2e5bfd8d75c8cddd6a802f9e2a2a82b626ec88fbcb5575e242a306bc1ebe9b'], lex: ['lex.50.50.bnen.s2t.bin.gz', 2264284, '8c4bf16a8a83f6c21a25f39eb1b1f935cb60e21a5afaa83b1e0fcd40e0180a82'], vocab: ['vocab.bnen.spm.gz', 437571, '11660de65a60243f944dc7a099beaeab8f061d8526aed15c476416a6dd906793'] },
    'en-ta': { model: ['model.enta.intgemm.alphas.bin.gz', 23206004, 'ea49da91490cd9b9a8fa11e9a15997d0f8fafefd4b35d9fa5123028becbc6bbb'], lex: ['lex.50.50.enta.s2t.bin.gz', 1434399, '49cef4534549e65f20eb34685f619d235d1e081856eb98f7e4e7f72ad04dae7c'], vocab: ['vocab.enta.spm.gz', 449763, 'f298bd508aea203450897907cafe1238c5e917721864f361ae7038adafff57af'] },
    'ta-en': { model: ['model.taen.intgemm.alphas.bin.gz', 23526938, 'f3cafdc392a0d2f8354d8eb6913aa8654b1e1f91a50554922fe82f05aa33d178'], lex: ['lex.50.50.taen.s2t.bin.gz', 2410364, '8842f8c6cdb15abc7523c706a3d99dd6d4f4eefb03625752fb5dda3a3195296f'], vocab: ['vocab.taen.spm.gz', 451486, '0e34d4d07742c809b26f756aa7d3eaa05b00d9d2d472d1646002b8f574e87e00'] },
    'en-te': { model: ['model.ente.intgemm.alphas.bin.gz', 12590862, '975698af4c7810bdac720590fa6c1fc9dee57c6b68c7bca535314e8bb5d96754'], lex: ['lex.50.50.ente.s2t.bin.gz', 1434105, '63eea185036a52cd43b70537ac3526a93dd8d04c7904daeffcf4a00d60f2ed6e'], vocab: ['vocab.ente.spm.gz', 448838, '1048434654e9a22eb960ad738650ecd2b989a5699bb7621f2a275698642c480d'] },
    'te-en': { model: ['model.teen.intgemm.alphas.bin.gz', 13202063, '78bbbf7d48277a0c8d05f04828a2c1c0b863f24cd743032c9ecd0a663d62f53c'], lex: ['lex.50.50.teen.s2t.bin.gz', 2209444, '4b2e7a95965f9a666a99cf1e913fb752452e5626b51f0dc46392cdd57491c210'], vocab: ['vocab.teen.spm.gz', 448555, 'ec8090b2c966058b1e1efc7dc951dd7c0ccfb66b1efc0dcfb1f4063b7a89e9d0'] },
    'en-mr': { model: ['model.enmr.intgemm.alphas.bin.gz', 22896929, 'abe49fc43de91f56acaa9a54ca12af46af54831536ceff05d44f1884646a0c14'], lex: ['lex.50.50.enmr.s2t.bin.gz', 1401383, 'd82ee8a5263ea6ea6f381fe3b7dbb5c1b9824b4b913624d13d06f7ecba3b17f9'], vocab: ['vocab.enmr.spm.gz', 443275, '7b0177f027fb647137a9907b51584593a77679fdd6b3a8b296016e2f4b4b1615'] },
    'mr-en': { model: ['model.mren.intgemm.alphas.bin.gz', 22289099, '2567f631a3dea1e36c6e8cfd561220ddc35752589de7869b01a7b58deb26f545'], lex: ['lex.50.50.mren.s2t.bin.gz', 2327949, '7ef1c10621b5dad2475582477d4b19a325d9b1742d07467c11732962bee0d73b'], vocab: ['vocab.mren.spm.gz', 443184, '4cc85cb2bdd625afc12009d69a060e370b9045abe7e411e6afb36bd703b924ca'] },
    'en-gu': { model: ['model.engu.intgemm.alphas.bin.gz', 12657911, '66003a2deb5b2bdf65748c344dbbb94d73b8f225aea3a66caab17b41c5e0ad2e'], lex: ['lex.50.50.engu.s2t.bin.gz', 1529098, '2ab0f92654a4314fc64ad52cfec32aaa1d187e969d209990fcac41c96a5073ae'], vocab: ['vocab.engu.spm.gz', 434881, '9f79169080b255c5683d9ad6cc263724b09b215cc1010cd7b9a2f5de2dcd5748'] },
    'gu-en': { model: ['model.guen.intgemm.alphas.bin.gz', 12917932, 'f78d8f7120b7e3092f83639f4b2600459ea016dabaed037f20e651d015ca070a'], lex: ['lex.50.50.guen.s2t.bin.gz', 2028621, '30b6417f113a993a73fb9f6b58db94df23e2a2192fe0f70b3a422019ccf33d31'], vocab: ['vocab.guen.spm.gz', 435011, '3113b3e5e6d507555858fda228517d407ebabc39d5d7e6e1522f9aa8f083a598'] },
    'en-zh': { model: ['model.enzh.intgemm.alphas.bin.gz', 33375922, '7f255403b3bb2502f08ac4d5ca397a8a5a13f899d2f2e987a4934e089d241d16'], lex: ['lex.50.50.enzh.s2t.bin.gz', 2536039, '806f75821c0b838f4a8f4afe5bab3db8289cb7e5187753ba04c3bceadd75687a'], srcvocab: ['srcvocab.enzh.spm.gz', 407784, '7846e3c236388390f4e5d321f8413d67f34c1bab5f066165eeb673bfd07607cc'], trgvocab: ['trgvocab.enzh.spm.gz', 425748, '4d641ce165b1f8478ee2ffb5149d2d46fab3779dc8fa1e9b97f9af1d2206c091'] },
    'zh-en': { model: ['model.zhen.intgemm.alphas.bin.gz', 32726806, 'c430e24baad44b8e4f725458e2454aec8a760faefbd0a4592c80f114b051f692'], lex: ['lex.50.50.zhen.s2t.bin.gz', 4822158, '216b4f87e61c89741114fa36b3cf01fb1e3a32cf0eb97bf1cb2f992951e8691b'], vocab: ['vocab.zhen.spm.gz', 738862, '244ac04cd4e2126852fc6f697b2aa1e04acad4492c5ec8b37453974f33f88183'] },
    'en-zh_hant': { model: ['model.enzh_hant.intgemm.alphas.bin.gz', 33291007, '79cb710e5e66bb0490368bf158f42aff800a0f9ef2f6449d98dfb654f2d02669'], lex: ['lex.50.50.enzh_hant.s2t.bin.gz', 2290215, 'b254c97043a9ba5ff2791abac8b411dc024de6257576745a522ccc6c92421870'], srcvocab: ['srcvocab.enzh_hant.spm.gz', 404976, '5ad55cf62d3e8b0a1cefacc0086b1ceb26d0df6415205714effa76bbb1a3063b'], trgvocab: ['trgvocab.enzh_hant.spm.gz', 416659, '324622c18601da5784569eeda74b77e5ae96b164657eb8029a9dabfdcd29803b'] },
    'zh_hant-en': { model: ['model.zh_hanten.intgemm.alphas.bin.gz', 33653648, '07af851b5a9160e84f3327e6f6151725e2712bed7b6b86edde5920fae107e55b'], lex: ['lex.50.50.zh_hanten.s2t.bin.gz', 3268812, '69046bfea1a70a556b5669be3c014958698683ef3c3f00b8dfd5c6b4e8f4f8ca'], srcvocab: ['srcvocab.zh_hanten.spm.gz', 423691, 'e28a5484fce525e13a6cde4737b2fac08cb3c9cc60c13da9a6395c38833f7936'], trgvocab: ['trgvocab.zh_hanten.spm.gz', 408143, '071d675ee1a1b5faffbde94910814998f187df9717b007ae56d54d0a6ae791ac'] },
    'en-ja': { model: ['model.enja.intgemm.alphas.bin.gz', 33052218, '99fc8fc120189930beadacb2eef4b049d0794ac6132d1266340e457c95730368'], lex: ['lex.50.50.enja.s2t.bin.gz', 2341409, '7966382f7a9ba15993c67721526921d8901caa0f8add56eff04e4bb327d57c11'], srcvocab: ['srcvocab.enja.spm.gz', 404352, '12d8ffc83fc0bb61494d95701f6a298bbad5c999a043d4a48a1c1bd61e092167'], trgvocab: ['trgvocab.enja.spm.gz', 431278, 'be7fec234b5fc94616276ee6cca69f3a8cbfa6762fdf278dfc6b11eaf669cc48'] },
    'ja-en': { model: ['model.jaen.intgemm.alphas.bin.gz', 32577435, 'ae56ffbb5556d8e4240b2f208a7c7a2449a4b627ac9d673981ed29eaadaab79d'], lex: ['lex.50.50.jaen.s2t.bin.gz', 4819610, '438152f5ccd982edb43e88ef51305e3ae7c7b66ee5c20a8fa425e9f1822f9b9b'], vocab: ['vocab.jaen.spm.gz', 746616, '12d693f5055525d5cc1e133c8c1b8ed787c77b9bb797400d9a14382ac69c1236'] },
    'en-ko': { model: ['model.enko.intgemm.alphas.bin.gz', 33738001, '91ebb959edc11b6ff63d28b5e237106047673e5be2dfec99169352fd98f0f1be'], lex: ['lex.50.50.enko.s2t.bin.gz', 3471311, '062ceb1b1173f81c5ece40fb45affb5b7cbd8eaaf295e5744647d0e94b04beef'], srcvocab: ['srcvocab.enko.spm.gz', 402480, '2227e5841e4376a3de47010a22f77762d9259c7459959744f2505721b93134a3'], trgvocab: ['trgvocab.enko.spm.gz', 412614, '676f821c4e0bab2f6b5af0e38fffdb7c053ad74ffa5a3e822e55fd2370af4008'] },
    'ko-en': { model: ['model.koen.intgemm.alphas.bin.gz', 32152814, '1fa9af76c6a954fce14243d698c02edea38b74b1f3d149ca6a4d7f8f88ba1b92'], lex: ['lex.50.50.koen.s2t.bin.gz', 4381854, '92d595d9e7cab334cf4560c4f66d0439bc4b9aeb644852f4eb280ccaf9aed587'], vocab: ['vocab.koen.spm.gz', 706864, '3b17fba7f58bde82f4ebd7ea0f51fa96fc22c8c5c20a4e905e0498f6da0ca46c'] },
    'en-th': { model: ['model.enth.intgemm.alphas.bin.gz', 22976729, '8e736bcca5844f977ee1ee653167e17bbc73d94e50bad18108335dba0b8b9837'], lex: ['lex.50.50.enth.s2t.bin.gz', 1601933, 'ae7b432685ed724d9f663e0b5b8fe834982597c679fb6f5afb2045d60cbd1d19'], vocab: ['vocab.enth.spm.gz', 450379, 'afa8d8be186df4c9b4acb684d9473e2dfd9f33e4f12b862fcef8cec34d323ecd'] },
    'th-en': { model: ['model.then.intgemm.alphas.bin.gz', 22974117, '16b0406382e6f0f2602fea63c517519173b647ea93fb130dcfe221f94cbc3126'], lex: ['lex.50.50.then.s2t.bin.gz', 2239323, '5208d8211cedf98618b096e53367034e6a58862713afc6037e47405a0b3dcb4a'], vocab: ['vocab.then.spm.gz', 451231, '75744883f180dbe53b5298e1b7bc3b24083ce1a3dfa54911306347f96bb897c6'] },
    'en-vi': { model: ['model.envi.intgemm.alphas.bin.gz', 24244705, '0c0c339e218ca55ee577e4f0f800ba5bd0ad57f76ac940978e95663cf36bbe4a'], lex: ['lex.50.50.envi.s2t.bin.gz', 2246027, '12e8809c89d33dd1052c1619733d84fb7be9f49e5e72102e71fcf9f13c47737a'], vocab: ['vocab.envi.spm.gz', 400183, '497f3de63d59fd9f89bafc5e215e5cc8a308981f49a94de813c8fd0490885e25'] },
    'vi-en': { model: ['model.vien.intgemm.alphas.bin.gz', 12914609, '30239a051e58cbc0f8e256b46b9234a2a59b714bb09c091897f92786942e9861'], lex: ['lex.50.50.vien.s2t.bin.gz', 1887658, '46a1a63af1fc0828e34ee23a2b2bc3daecf8ea30681a1b21dcb2461c61d1076f'], vocab: ['vocab.vien.spm.gz', 375643, 'cb532c07aeeb22e22f1319b0cff91659e7e8a8bbfd67b18f1eb513d277368474'] },
    'en-id': { model: ['model.enid.intgemm.alphas.bin.gz', 12503257, '08bf854041ee20e955c013f17d86ae562b29388304151071e176b579e78fb0be'], lex: ['lex.50.50.enid.s2t.bin.gz', 1734565, '41853979c81022487542eceed4994078bd144c63fff84a421616f3cc8f3162c1'], vocab: ['vocab.enid.spm.gz', 379806, '49af04de6f0e3c21afcb274e7a6931c8f9efae38932e2671b692bf1b6f6d279b'] },
    'id-en': { model: ['model.iden.intgemm.alphas.bin.gz', 13010657, '625c237e7d1cdc12b0d9e2e666c0d3b674e13d50461268467aaa0b78c2cc5d93'], lex: ['lex.50.50.iden.s2t.bin.gz', 1818222, '029091e65df311e17c7e5a199505372dc3892937046b918ac18695aede08e344'], vocab: ['vocab.iden.spm.gz', 379859, '74daf618f0c78d508fda867f30983e9e5679a4e21c4cd42f5dcd5e501448f48e'] },
    'en-ms': { model: ['model.enms.intgemm.alphas.bin.gz', 13039668, 'd067740465b320693c79d9ebe32b9de911a3340d0a0b2ff408a3e9126980af49'], lex: ['lex.50.50.enms.s2t.bin.gz', 2044118, 'af50b88c0072cc3762774f2d5021911cbf40e577cf2903e80824397e5abdffb1'], vocab: ['vocab.enms.spm.gz', 404033, '26c4054e6712e3ad44a4a28ebb4e91dcd0f9b41848997bbfaf90ba5aee3fc99c'] },
    'ms-en': { model: ['model.msen.intgemm.alphas.bin.gz', 12538542, 'de212e0d42428858ee96027329ab1d55a6e77754ecaaa17ab58ad03e71c16fb1'], lex: ['lex.50.50.msen.s2t.bin.gz', 2141259, '456ad116209370d6ba4b5f90c4143ee008d02610dea582922b1b2d6cff0b0200'], vocab: ['vocab.msen.spm.gz', 403877, '1755f6619ae37dc8d694ebbec7b095b014ce6dc27ed8aac37bd7c749192e6997'] },
    'en-tl': { model: ['model.entl.intgemm.alphas.bin.gz', 23500661, 'b04d64df4bcc1eef3c8a697052a0e4542cbce1c56192e6a6d044b4766b787786'], lex: ['lex.50.50.entl.s2t.bin.gz', 1412886, '51e74c9c75fc915dafad998f4fe41a5607c1c37237f58178056b90a46d178748'], vocab: ['vocab.entl.spm.gz', 408817, '8744f8a824935e4d5703ced3582180737ee52088da8be8d94ce321f0fea02627'] },
    'tl-en': { model: ['model.tlen.intgemm.alphas.bin.gz', 23110247, '15036df3f096c21291c9559e71da6ba315d0363c93de30debb9219b87080084c'], lex: ['lex.50.50.tlen.s2t.bin.gz', 2546344, 'adba11d0558900238dad1e88bdaf0047f36cb8e99c68f64586f7a232608c266f'], vocab: ['vocab.tlen.spm.gz', 408906, '546a5117cc9767ce42d031d74cedac01c6c8e05864b7fd465aaa56b8e868c8eb'] },
    'en-ca': { model: ['model.enca.intgemm.alphas.bin.gz', 23174479, '78c40c9f71e3456021d7aadd4cfd4e0b3665bd202e31eb0da09d1b835503b28d'], lex: ['lex.50.50.enca.s2t.bin.gz', 2085904, 'ee1445b2517bb5fc13312890d0154e847279e0a780d72ee5f3b5b13867ab84ce'], vocab: ['vocab.enca.spm.gz', 409866, '873d5c52e9ff336a8dd24695de1ef4293c82f71e8e8a1c5370791292192c35d9'] },
    'ca-en': { model: ['model.caen.intgemm.alphas.bin.gz', 22787743, '7b27f998a05917ca3f854d1ac45e70f8b23119d3b132114b57cbaaafe6cc63d0'], lex: ['lex.50.50.caen.s2t.bin.gz', 2257590, '3f8c8c81ab110e3dd77bca0c1b39e66e352cdf3da95e5275a148478cf81942f4'], vocab: ['vocab.caen.spm.gz', 409662, '93398a42647c0af477281e9c2156f494641c18191800204b2516360ca1abb111'] },
    'en-eu': { model: ['model.eneu.intgemm.alphas.bin.gz', 23068167, 'bb541caf59ff3abd99ccd6270640b47f07831b1615355033cb94d841b5ea0a26'], lex: ['lex.50.50.eneu.s2t.bin.gz', 1638880, '801983dc96c65194ca5f4b4091b6b94a995695b274eb7712f9dc60676f1e59aa'], vocab: ['vocab.eneu.spm.gz', 409774, 'ff4a327aeae0d1fac1b2a331980e9e518b8e0778ce62eb557fc6d997101321be'] },
    'eu-en': { model: ['model.euen.intgemm.alphas.bin.gz', 23241057, '8786171cbe14aa01689d1bf3c276ec1f4ad4072ef42aad9a4b40f5b22366c147'], lex: ['lex.50.50.euen.s2t.bin.gz', 1896953, '7db2a5118755783785d5d8c7abbd17fbb355dadd4133139ddf74a7c50dac6f4e'], vocab: ['vocab.euen.spm.gz', 412669, '374721d13320d60ba9087d75030d8aa18f94dcaf102ac94251ba9e520600277a'] },
    'en-gl': { model: ['model.engl.intgemm.alphas.bin.gz', 23427851, 'a1c5bb32756e0165ac3cb9cd5d68eabb08db5d649d532e38be0728729bbb33ef'], lex: ['lex.50.50.engl.s2t.bin.gz', 1598079, '3df735baa7c32d22d2e8d42f7279fbcc059e384f5c60be6f641dd621a5ea756d'], vocab: ['vocab.engl.spm.gz', 410563, '160e04cc1f2b165d7f17b27027c74d144660589b155f17832ad754657cd8587e'] },
    'gl-en': { model: ['model.glen.intgemm.alphas.bin.gz', 23054964, 'bb1816755766dbb88c6eb8668cdd4aab49f2734acc58645e898696e42bc93d87'], lex: ['lex.50.50.glen.s2t.bin.gz', 2191952, 'ad9d0fd9d086347d4203c30a48b8d70454e5f47b208aeba71885b43b582f1546'], vocab: ['vocab.glen.spm.gz', 410400, '62378ca0109bb10f85c0b2c4999dc947452bd500539bfc63f9d61a43b0a7dc8f'] },
    'en-is': { model: ['model.enis.intgemm.alphas.bin.gz', 22588003, '2197e9070d9da37ad15cd9b71650006bc1703ef84b09e136d25dbda025a793df'], lex: ['lex.50.50.enis.s2t.bin.gz', 1977789, 'ac58e32149fde7fc848312ff4eb2b41679d08d2244ee329085d147bd776457e9'], vocab: ['vocab.enis.spm.gz', 413543, '38d5822b0b6de5198d28c0c60fd87b3957d2b02b1bc9882778e6cc04dc8a79db'] },
    'is-en': { model: ['model.isen.intgemm.alphas.bin.gz', 23229378, 'b718b397b3c5cd1227bdfff61f5103a63991f73ecd47d462cccafbdbda4647b2'], lex: ['lex.50.50.isen.s2t.bin.gz', 2012853, 'a6a84f722b707da7684a47088ee569ebf8703ac210fa7655a871fa8fc4d0be95'], vocab: ['vocab.isen.spm.gz', 412304, '410332d7d2821eda3697d7b69748fe11510eedcd8a62a4aa5b014fc5be16b728'] },
    'en-af': { model: ['model.enaf.intgemm.alphas.bin.gz', 23561122, '42e0295b3dc0dfa933d3fe38332e5f213a75a651f0a33ceea9e825b4dace7783'], lex: ['lex.50.50.enaf.s2t.bin.gz', 1667268, '1b44bcffeed3096e7dfdbf536bed0bbe73f002590208db4d99b2351469f88489'], vocab: ['vocab.enaf.spm.gz', 409344, '2dfecb5a5e2182f3ee235ac612f6a259c8a77d665fdca4cb50e959ffec9cded7'] },
    'af-en': { model: ['model.afen.intgemm.alphas.bin.gz', 23479680, '0346a8b3e3a0d9fbe65012b80d2d56c1ce027725b4065442c7eeda635b606def'], lex: ['lex.50.50.afen.s2t.bin.gz', 2133684, '7e8fd0a4043ae2118d9f1552037c4c40a8887d1ecc05161eb7c27dec0aa7ba41'], vocab: ['vocab.afen.spm.gz', 408581, '3fb78ba5b6965c131c6437a3862e20540121b5cd5b2c7e8aa1760f2e780926ed'] }
  };

  const base = (code) => String(code || '').split('-')[0];
  // the app's language codes (js/lang.js) → the models': Chinese written each
  // way has its own; Croatian and Serbian go into English by one model
  const CODE = { 'zh-Hans': 'zh', 'zh-Hant': 'zh_hant' };
  const INTO_EN = { hr: 'hbs', sr: 'hbs' };
  const code = (c) => CODE[c] || base(c);
  const ends = (pair) => pair.split('-');
  // the engine's names for a translation: the source as its model has it
  function names(from, to) {
    const t = code(to);
    let f = code(from);
    if (f === t) return null;
    if (INTO_EN[f] && !MODELS[f + '-' + t]) f = INTO_EN[f];
    return [f, t];
  }
  // the models a pair needs, through English if there is no direct one
  function route(from, to) {
    const n = names(from, to);
    if (!n) return null;
    const [f, t] = n;
    if (MODELS[f + '-' + t]) return [f + '-' + t];
    if (MODELS[f + '-en'] && MODELS['en-' + t]) return [f + '-en', 'en-' + t];
    return null;
  }
  const urlOf = (pair, file) => HOST + pair + '/' + file[0];
  const ALL = new Map(Object.entries(MODELS).flatMap(([p, fs]) => Object.values(fs).map((f) => [urlOf(p, f), { url: urlOf(p, f), size: f[1], sha: f[2] }])));
  const filesOf = (from, to) => (route(from, to) || []).flatMap((p) => Object.values(MODELS[p]).map((f) => ALL.get(urlOf(p, f))));

  async function toDownload(from, to) {
    let n = 0;
    for (const f of filesOf(from, to)) if (!(await NpRemote.kept(f.url, KEEP))) n += f.size;
    return n;
  }

  // A model file, downloaded once and kept (js/remote.js); unpacked, as the
  // engine takes it. onBytes(n) as it arrives.
  const getFile = (f, onBytes) => NpRemote.get(f, KEEP, onBytes, {
    failed: (status) => _('Could not download the translation model ({status}).', { status }),
    damaged: _('The translation model did not download correctly. Try again.')
  });

  // Downloads (or finds kept) what a pair needs, with progress (0…1).
  const ready = new Map(); // url → Promise<ArrayBuffer>, until the engine takes it
  async function fetchModels(from, to, onProgress) {
    const files = filesOf(from, to);
    const total = files.reduce((n, f) => n + f.size, 0);
    const got = new Map();
    const tell = () => onProgress && onProgress([...got.values()].reduce((a, b) => a + b, 0) / total);
    await Promise.all(files.map((f) => {
      if (!ready.has(f.url)) {
        ready.set(f.url, getFile(f, (n) => { got.set(f.url, n); tell(); }));
        ready.get(f.url).catch(() => ready.delete(f.url));
      } else got.set(f.url, f.size);
      return ready.get(f.url);
    }));
    tell();
  }

  /* ----- Noteshack's engine ----- */

  let engine = null; // Promise<BatchTranslator>
  let broken = null; // why the engine stopped
  const pending = new Set(); // { reject } of translations not yet back
  let loaded = new Set(); // the pairs the engine has been given

  function failAll(err) {
    broken = err instanceof Error ? err : new Error((err && err.message) || _('The translator stopped.'));
    for (const p of pending) p.reject(broken);
    pending.clear();
    const e = engine;
    engine = null;
    loaded = new Set();
    if (e) e.then((t) => t.delete()).catch(() => {});
  }

  function loadEngine() {
    if (!engine) {
      broken = null;
      engine = (async () => {
        const B = await import(new URL('vendor/bergamot/translator.js', document.baseURI).href);
        class Backing extends B.TranslatorBacking {
          async loadModelRegistery() {
            return Object.entries(MODELS).map(([pair, files]) => ({
              from: ends(pair)[0], to: ends(pair)[1],
              files: Object.fromEntries(Object.entries(files).map(([part, f]) => [part, { name: urlOf(pair, f), size: f[1], expectedSha256Hash: f[2] }]))
            }));
          }
          async fetch(url) {
            if (!ready.has(url)) ready.set(url, getFile(ALL.get(url), () => {}));
            const p = ready.get(url);
            ready.delete(url); // the engine keeps its own copy from here
            return p;
          }
        }
        // (the options are copied into the engine's worker, so no functions in them)
        const options = { workers: 1, batchSize: 8, cacheSize: 0, useNativeIntGemm: false, downloadTimeout: 0, pivotLanguage: 'en' };
        const backing = new Backing(options);
        backing.onerror = failAll;
        const t = new B.BatchTranslator(options, backing);
        t.onerror = failAll;
        return t;
      })();
      engine.catch(failAll);
    }
    return engine;
  }

  // The engine keeps every model it has loaded, and runs out of memory after
  // a few: a new pair of languages starts it afresh, unless it is busy.
  async function openOurs(from, to, onProgress) {
    await fetchModels(from, to, onProgress);
    const need = route(from, to);
    if (engine && pending.size === 0 && need.some((p) => !loaded.has(p)) && loaded.size) {
      const e = engine;
      engine = null;
      e.then((x) => x.delete()).catch(() => {});
      loaded = new Set();
    }
    for (const p of need) loaded.add(p);
    const t = await loadEngine();
    const [f, g] = names(from, to);
    return {
      markup: true,
      translate: (html) => new Promise((resolve, reject) => {
        if (broken) { reject(broken); return; }
        const p = { reject };
        pending.add(p);
        t.translate({ from: f, to: g, text: html, html: true }).then((r) => { pending.delete(p); resolve(r.target.text); },
          (e) => { pending.delete(p); reject(broken || e); });
      }),
      close() {}
    };
  }

  /* ----- the browser's engine ----- */

  const bcp = (code) => (code === 'zh-Hans' ? 'zh' : code);

  async function browser(from, to) {
    if (!('Translator' in self) || base(from) === base(to)) return null;
    try {
      const a = await self.Translator.availability({ sourceLanguage: bcp(from), targetLanguage: bcp(to) });
      return a === 'available' ? 'available' : (a === 'downloadable' || a === 'downloading') ? 'downloadable' : null;
    } catch (e) { return null; }
  }

  async function openBrowser(from, to, onProgress) {
    const t = await self.Translator.create({
      sourceLanguage: bcp(from), targetLanguage: bcp(to),
      monitor(m) { m.addEventListener('downloadprogress', (e) => onProgress && onProgress(e.total ? e.loaded / e.total : e.loaded)); }
    });
    if (onProgress) onProgress(1);
    return { markup: false, translate: (text) => t.translate(text), close: () => { try { t.destroy(); } catch (e) { /* gone */ } } };
  }

  /* ----- online: Noteshack's service on Cloudflare ----- */

  const API = 'https://api.noteshack.org/translate';
  const BUSY_WAIT = 8000; // ms between tries while the service is busy
  // the app's language codes → the model's; Chinese written the traditional
  // way can be translated from, not into
  const M2M = { nb: 'no', 'zh-Hans': 'zh', 'zh-Hant': 'zh' };
  const M2M_LANGS = new Set(['en', 'es', 'fr', 'de', 'pt', 'it', 'nl', 'pl', 'sv', 'da', 'no', 'fi', 'cs', 'sk', 'hu', 'ro', 'hr', 'sl', 'et', 'lv', 'lt',
    'el', 'ru', 'uk', 'bg', 'sr', 'tr', 'ar', 'he', 'fa', 'ur', 'hi', 'bn', 'ta', 'te', 'mr', 'gu', 'pa', 'zh', 'ja', 'ko', 'th', 'vi', 'id',
    'ms', 'tl', 'sw', 'ca', 'gl', 'ga', 'cy', 'is', 'af']);
  const m2m = (code) => (M2M[code] || code);
  function online(from, to) {
    const f = m2m(from), t = m2m(to);
    return to !== 'zh-Hant' && f !== t && M2M_LANGS.has(f) && M2M_LANGS.has(t);
  }

  // Formatting goes to the service as numbered tags (<x1>…</x1>, and <x2/>
  // for a picture, a break or a word kept as it is), which the model keeps
  // around the words they belong to; they come back as the elements they
  // stood for. A translation that loses or muddles them comes back as plain
  // text, the elements it stood beside put back by restore().
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const unesc = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const TAG = /<(\/?)x(\d+)(\/?)>/g;
  function toTags(html) {
    const box = inert.createElement('div');
    box.innerHTML = html;
    const els = [];
    const walk = (n) => [...n.childNodes].map((k) => {
      if (k.nodeType === 3) return esc(k.nodeValue);
      if (k.nodeType !== 1) return '';
      const i = els.push(k);
      return k.firstChild ? '<x' + i + '>' + walk(k) + '</x' + i + '>' : '<x' + i + '/>';
    }).join('');
    return { text: walk(box), els };
  }
  function fromTags(text, els) {
    const box = inert.createElement('div');
    const stack = [[box, 0]];
    const used = new Set();
    let at = 0;
    TAG.lastIndex = 0;
    for (let m = TAG.exec(text); m; m = TAG.exec(text)) {
      const top = stack[stack.length - 1];
      if (m.index > at) top[0].append(unesc(text.slice(at, m.index)));
      at = TAG.lastIndex;
      const i = +m[2], el = els[i - 1];
      if (m[1]) {
        if (top[1] !== i || m[3]) return null;
        stack.pop();
        continue;
      }
      if (!el || used.has(i) || !!m[3] !== !el.firstChild) return null;
      used.add(i);
      const copy = el.cloneNode(false);
      top[0].append(copy);
      if (!m[3]) stack.push([copy, i]);
    }
    if (stack.length !== 1 || used.size !== els.length) return null;
    if (at < text.length) box.append(unesc(text.slice(at)));
    return box.innerHTML;
  }
  const plainOf = (text) => esc(unesc(text.replace(TAG, '')));

  // The most the online service takes in one piece of text.
  const MAX_PIECE = 2000;
  // written without spaces between words and sentences
  const NO_SPACES = new Set(['zh', 'ja', 'th', 'lo', 'km', 'my']);
  // Cuts tagged text (see toTags) longer than the service takes into pieces:
  // at a sentence's end, else at a space, else (text with no spaces) at a
  // character; never inside a tag, a character code (&amp;) or an emoji.
  // Each piece is { gap, open, text, close }: what stood before it (spaces,
  // line breaks), and the tags it must open and close to stand complete.
  function cutLong(text) {
    const lead = text.match(/^\s*/)[0], tail = text.slice(lead.length).match(/\s*$/)[0];
    const s = text.slice(lead.length, text.length - tail.length);
    // where a cut may not go: inside a tag or a character code, or between
    // the halves of one character
    const bad = new Uint8Array(s.length + 1);
    for (const m of s.matchAll(/<[^>]*>|&[#\w]+;/g)) bad.fill(1, m.index + 1, m.index + m[0].length);
    for (let i = 1; i < s.length; i++) if (/[\uDC00-\uDFFF]/.test(s[i]) && /[\uD800-\uDBFF]/.test(s[i - 1])) bad[i] = 1;
    // room left for the tags a piece opens and closes
    const room = MAX_PIECE - 200;
    const parts = [];
    let at = 0, gap = '', open = [];
    while (at < s.length) {
      let cut = s.length;
      if (s.length - at > room) {
        const end = at + room;
        const win = s.slice(at, end + 1);
        let best = -1, space = -1, safe = -1;
        // sentence ends: the cut after the stop (and any quote, bracket or
        // closing tag after it), before the space
        for (const m of win.matchAll(/[.!?]["'\u201D\u2019)\]]*(?:<\/x\d+>)*(?=\s)|[\u3002\uFF01\uFF1F]["'\u201D\u2019\u300D\u300F\uFF09)]*(?:<\/x\d+>)*/g)) {
          const i = at + m.index + m[0].length;
          if (i > at && i <= end && !bad[i]) best = i;
        }
        if (best < 0) {
          for (const m of win.matchAll(/\s+/g)) { const i = at + m.index; if (i > at && i <= end && !bad[i]) space = i; }
          if (space < 0) for (let i = end; i > at; i--) if (!bad[i]) { safe = i; break; }
        }
        cut = best > 0 ? best : space > 0 ? space : safe > 0 ? safe : end;
      }
      // the tags open where this piece ends
      const stack = open.slice();
      for (const m of s.slice(at, cut).matchAll(TAG)) {
        if (m[3]) continue;
        if (m[1]) stack.pop(); else stack.push(+m[2]);
      }
      parts.push({ gap, open: open.map((i) => '<x' + i + '>').join(''), text: s.slice(at, cut), close: stack.slice().reverse().map((i) => '</x' + i + '>').join('') });
      open = stack;
      gap = s.slice(cut).match(/^\s*/)[0];
      at = cut + gap.length;
    }
    return { lead, parts, tail };
  }

  // Pieces of text are gathered into requests (the service takes up to 32
  // and 12,000 characters at once), two requests at a time.
  function openOnline(from, to, onProgress) {
    const f = m2m(from), t = m2m(to);
    const queue = []; // { text, resolve, reject }
    let timer = null, running = 0, closed = false;
    const why = (status, body) => (status === 429 && body && body.error === 'share'
      ? _('You’ve used today’s share of the online translator. It starts again at midnight UTC; Noteshack’s own translator, on this computer, still works.')
      : status === 429
      ? _('The online translator is busy, or has reached today’s limit. Try again later, or choose a translator on this computer.')
      : _('The online translator could not be reached ({status}).', { status }));
    async function send(batch) {
      running++;
      try {
        let res, body;
        // busy (the service's limit for each visitor, a minute at a time):
        // wait and carry on, as a long PDF can ask more often than that
        for (let tries = 0; ; tries++) {
          try {
            res = await fetch(API, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ from: f, to: t, texts: batch.map((b) => b.text) }), credentials: 'omit', referrerPolicy: 'no-referrer' });
          } catch (e) { throw new Error(_('The online translator could not be reached. Check your connection.')); }
          body = null;
          try { body = await res.json(); } catch (e) { /* none */ }
          if (res.status !== 429 || !body || body.error !== 'busy' || tries >= 8 || closed) break;
          await new Promise((r) => setTimeout(r, BUSY_WAIT));
        }
        if (!res.ok || !body || !Array.isArray(body.texts) || body.texts.length !== batch.length) throw new Error(why(res.status, body));
        batch.forEach((b, i) => b.resolve(String(body.texts[i])));
      } catch (e) {
        for (const b of batch) b.reject(e);
      } finally {
        running--;
        pump();
      }
    }
    function pump() {
      while (queue.length && running < 2 && !closed) {
        const batch = [];
        let size = 0;
        while (queue.length && batch.length < 32 && size + queue[0].text.length <= 12000) { size += queue[0].text.length; batch.push(queue.shift()); }
        send(batch);
      }
    }
    function ask(text) {
      return new Promise((resolve, reject) => {
        if (closed) { reject(new Error(_('The translator stopped.'))); return; }
        queue.push({ text, resolve, reject });
        clearTimeout(timer);
        timer = setTimeout(pump, 20);
      });
    }
    // A paragraph longer than the service takes goes in pieces (cut by
    // cutLong), each translated on its own and put back with what stood
    // between them; formatting running across a cut is closed and reopened
    // there, and joined again once translated.
    async function one(text) {
      if (text.length <= MAX_PIECE) return ask(text);
      const { lead, parts, tail } = cutLong(text);
      const done = await Promise.all(parts.map((p) => ask(p.open + p.text + p.close).then((s) => s.trim())));
      let out = '';
      done.forEach((s, i) => {
        const p = parts[i];
        // the formatting carried over this cut: closed here, opened again next
        if (i && p.open && s.startsWith(p.open) && out.endsWith(parts[i - 1].close)) {
          out = out.slice(0, out.length - parts[i - 1].close.length);
          s = s.slice(p.open.length);
        }
        out += (i ? spaced(p.gap) : '') + s;
      });
      return lead + out + tail;
    }
    // what stood between two pieces: in a language written without spaces,
    // only its line breaks
    const spaced = (gap) => (NO_SPACES.has(base(to)) ? gap.replace(/[^\n]/g, '') : gap);
    if (onProgress) onProgress(1);
    return Promise.resolve({
      markup: true,
      translate: async (html) => {
        const { text, els } = toTags(html);
        const out = await one(text);
        return fromTags(out, els) ?? plainOf(out);
      },
      close() { closed = true; for (const b of queue.splice(0)) b.reject(new Error(_('The translator stopped.'))); }
    });
  }

  function open(from, to, engineName, onProgress) {
    if (engineName === 'online') return openOnline(from, to, onProgress);
    return engineName === 'browser' ? openBrowser(from, to, onProgress) : openOurs(from, to, onProgress);
  }

  /* ----- documents ----- */

  const BLOCK = /^(P|H[1-6]|LI|TD|TH|BLOCKQUOTE|DIV|DT|DD|FIGCAPTION|CAPTION|UL|OL|DL|TABLE|THEAD|TBODY|TFOOT|TR|FIGURE|SECTION|ARTICLE|HEADER|FOOTER|ASIDE|HR|PRE|ADDRESS|DETAILS|SUMMARY)$/;
  // left exactly as they are: pictures, code, and anything marked so
  const PROTECT = 'img,input,code,kbd,samp,var,svg,math,video,audio,iframe,object,[translate="no"],[contenteditable="false"]';
  // a document that shows nothing and loads nothing, to take HTML apart in
  const inert = document.implementation.createHTMLDocument('');
  const hasWords = (n) => /\p{L}/u.test(n.textContent);
  const skipped = (el) => el.tagName === 'PRE' || el.matches(PROTECT);

  // The paragraphs: blocks holding only inline content. Inline text sitting
  // beside blocks (a list item with a list inside it) is wrapped in a span
  // to make a paragraph of its own.
  function units(root) {
    const out = [];
    (function walk(node, isRoot) {
      if (!isRoot && skipped(node)) return;
      const kids = [...node.childNodes];
      const isBlock = (k) => k.nodeType === 1 && BLOCK.test(k.tagName);
      if (!isRoot && !kids.some(isBlock)) { if (hasWords(node)) out.push(node); return; }
      let run = [];
      const flush = () => {
        if (run.some((k) => (k.nodeType === 3 || (k.nodeType === 1 && !skipped(k))) && hasWords(k))) {
          const s = node.ownerDocument.createElement('span');
          run[0].before(s);
          s.append(...run);
          out.push(s);
        }
        run = [];
      };
      for (const k of kids) { if (isBlock(k)) { flush(); walk(k, false); } else if (k.nodeType === 1 || k.nodeType === 3) run.push(k); }
      flush();
    })(root, true);
    return out;
  }

  const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // Swaps what must not be translated for numbered stand-ins.
  function protect(box, keep, plain) {
    const saved = [];
    const stand = (node) => {
      const i = saved.length;
      const ph = box.ownerDocument.createElement('img');
      ph.setAttribute('data-np-k', i);
      saved.push({ node, ph });
      return ph;
    };
    for (const el of [...box.querySelectorAll(PROTECT)]) {
      if (!box.contains(el) || (el.parentElement !== box && el.parentElement.closest(PROTECT) && box.contains(el.parentElement.closest(PROTECT)))) continue;
      el.replaceWith(stand(el));
    }
    if (plain) for (const br of [...box.querySelectorAll('br')]) br.replaceWith(stand(br));
    const words = (keep || []).map((w) => String(w).trim()).filter(Boolean).sort((a, b) => b.length - a.length);
    if (words.length) {
      const re = new RegExp('(?<![\\p{L}\\p{N}])(' + words.map(escRe).join('|') + ')(?![\\p{L}\\p{N}])', 'gu');
      const walker = box.ownerDocument.createTreeWalker(box, NodeFilter.SHOW_TEXT);
      const texts = [];
      for (let n = walker.nextNode(); n; n = walker.nextNode()) texts.push(n);
      for (const t of texts) {
        const v = t.nodeValue;
        re.lastIndex = 0;
        if (!re.test(v)) continue;
        const parts = [];
        let at = 0;
        v.replace(re, (m, w, i) => { parts.push(v.slice(at, i), stand(box.ownerDocument.createTextNode(m))); at = i + m.length; return m; });
        parts.push(v.slice(at));
        t.replaceWith(...parts.filter((p) => p !== ''));
      }
    }
    // whether a space stood either side, to put it back if the engine drops it
    for (const s of saved) {
      const prev = s.ph.previousSibling, next = s.ph.nextSibling;
      s.before = !!(prev && /\s$/.test(prev.textContent));
      s.after = !!(next && /^\s/.test(next.textContent));
    }
    return saved;
  }

  function restore(box, saved) {
    for (const ph of [...box.querySelectorAll('img[data-np-k]')]) {
      const s = saved[+ph.getAttribute('data-np-k')];
      if (!s) { ph.remove(); continue; }
      const prev = ph.previousSibling, next = ph.nextSibling;
      if (s.after && next && next.nodeType === 3 && /^[\p{L}\p{N}]/u.test(next.nodeValue)) next.nodeValue = ' ' + next.nodeValue;
      if (s.before && prev && prev.nodeType === 3 && /[\p{L}\p{N},;:]$/u.test(prev.nodeValue)) prev.nodeValue += ' ';
      if (next && next.nodeType === 3) next.nodeValue = next.nodeValue.replace(/^\s{2,}/, ' ');
      if (prev && prev.nodeType === 3) prev.nodeValue = prev.nodeValue.replace(/\s{2,}$/, ' ');
      ph.replaceWith(s.node);
      s.used = true;
    }
    // anything the engine lost goes at the end rather than vanishing
    for (const s of saved) if (!s.used) box.append(' ', s.node);
  }

  // One paragraph's contents (HTML) → translated (HTML).
  async function unit(html, t, keep) {
    const box = inert.createElement('div');
    box.innerHTML = html;
    if (!hasWords(box)) return html;
    const saved = protect(box, keep, !t.markup);
    if (!hasWords(box)) return html;
    if (t.markup) {
      box.innerHTML = await t.translate(box.innerHTML);
    } else {
      // plain text: the pieces between the stand-ins, each on its own
      const parts = [];
      let text = '';
      const flush = () => { if (text) parts.push(text); text = ''; };
      const walker = inert.createTreeWalker(box, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (n.nodeType === 3) text += n.nodeValue;
        else if (n.matches('img[data-np-k]')) { flush(); parts.push(n); }
      }
      flush();
      const out = await Promise.all(parts.map(async (p) => {
        if (typeof p !== 'string') return p;
        if (!/\p{L}/u.test(p)) return inert.createTextNode(p);
        const lead = p.match(/^\s*/)[0], trail = p.match(/\s*$/)[0];
        return inert.createTextNode(lead + (await t.translate(p.trim())) + trail);
      }));
      box.replaceChildren(...out);
    }
    restore(box, saved);
    return box.innerHTML;
  }

  // A whole document: every paragraph, the engine taking them in batches.
  // onUnit(done, total) as they come back.
  async function translateDocument(html, t, opts = {}) {
    const root = inert.createElement('div');
    root.innerHTML = html;
    const list = units(root);
    const originals = [];
    let done = 0;
    if (opts.onUnit) opts.onUnit(0, list.length);
    await Promise.all(list.map(async (u, i) => {
      originals[i] = u.innerHTML;
      u.innerHTML = await unit(u.innerHTML, t, opts.keep);
      u.setAttribute('data-np-tr', i);
      done++;
      if (opts.onUnit) opts.onUnit(done, list.length);
    }));
    return { html: root.innerHTML, originals };
  }

  window.NpTranslate = {
    ours: (from, to) => !!route(from, to),
    throughEnglish: (from, to) => (route(from, to) || []).length === 2,
    // Noteshack's engine keeps formatting inside a paragraph, but not into
    // languages written without spaces between words (it loses its place)
    keepsFormatting: (from, to) => !['zh', 'zh_hant', 'ja', 'th'].includes(code(to)),
    browser, online, toDownload, open, unit,
    document: translateDocument,
    // the languages Noteshack's engine translates between
    languages: () => NpLang.list.map((l) => l.code).filter((c) => c === 'en' || route(c, 'en'))
  };
})();
