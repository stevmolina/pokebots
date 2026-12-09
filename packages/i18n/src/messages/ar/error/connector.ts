import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/connector";

export const messages = {
  "error.connector.githubUnavailable": "لا يتضمن إصدار Pokebots هذا GitHub App.",
  "error.connector.githubDenied": "تم رفض تسجيل الدخول إلى GitHub.",
  "error.connector.githubCodeExpired": "انتهت صلاحية رمز GitHub. اتصل بـ GitHub مرة أخرى.",
  "error.connector.githubDeviceFlowDisabled": "لا يسمح GitHub App بتسجيل الدخول عبر الجهاز.",
  "error.connector.githubClientUnknown": "لا يعرف GitHub معرّف Client ID لهذا GitHub App.",
  "error.connector.githubUnexpected": "أرسل GitHub إجابة غير متوقعة: {detail}",
  "error.connector.githubUnreachable": "لا يمكن لـ Pokebots الوصول إلى GitHub: {detail}",
  "error.connector.githubExpired": "انتهت صلاحية الاتصال بـ GitHub. اتصل بـ GitHub مرة أخرى.",
  "error.connector.githubFileUnreadable": "ملف اتصال GitHub غير قابل للقراءة.",
  "error.connector.githubFileTooLarge": "ملف اتصال GitHub كبير جدًا.",
  "error.connector.agentComputerMemberSignInNeeded":
    "خدمة Agent Computer غير متصلة. اطلب من مالك الخادم أو أحد مسؤوليه تسجيل الدخول إلى Pokebots أو إضافة مفتاح API في إعدادات الخادم ← الحواسيب السحابية.",
  "error.connector.agentComputerSignInNeeded":
    "Agent Computer غير متصل. سجّل الدخول إلى Pokebots، أو أضف مفتاح API في إعدادات الخادم > أجهزة الكمبيوتر السحابية.",
  "error.connector.linkDenied": "تم رفض تسجيل الدخول إلى Link.",
  "error.connector.linkCodeExpired": "انتهت صلاحية تسجيل الدخول إلى Link. اتصل بـ Link مرة أخرى.",
  "error.connector.linkUnexpected": "أرسل Link إجابة غير متوقعة: {detail}",
  "error.connector.linkUnreachable": "لا يمكن لـ Pokebots الوصول إلى Link: {detail}",
  "error.connector.linkExpired": "انتهت صلاحية الاتصال بـ Link. اتصل بـ Link مرة أخرى.",
  "error.connector.linkNotConnected": "Link غير متصل. اربطه في إعدادات الخادم > الخزنة > البطاقات.",
  "error.connector.linkNoCard": "لا يحتوي حساب Link على بطاقة. أضف بطاقة في Link.",
  "error.connector.linkFileUnreadable": "ملف اتصال Link غير قابل للقراءة.",
  "error.connector.linkFileTooLarge": "ملف اتصال Link كبير جدًا.",
  "error.connector.onePasswordCliMissing":
    "لا يمكن لـ Pokebots العثور على 1Password CLI. ثبّته وفعّل تكامله في تطبيق 1Password، أو استخدم رمز حساب خدمة.",
  "error.connector.onePasswordCliInstallFailed":
    "تعذّر على Pokebots تثبيت 1Password CLI. تحقق من الاتصال بالإنترنت، ثم حاول مرة أخرى.",
  "error.connector.onePasswordCliSignedOut":
    "لم يتم تسجيل الدخول إلى 1Password CLI. فعّل تكامله في تطبيق 1Password، ثم اتصل مرة أخرى.",
  "error.connector.onePasswordAppUnreachable":
    "لا يستطيع Pokebots الوصول إلى تطبيق 1Password. افتح 1Password وافتح قفله. في Settings > Developer، تأكد من تشغيل «Integrate with 1Password CLI». ثم حاول مرة أخرى.",
  "error.connector.onePasswordCliFailed": "فشل 1Password CLI: {detail}",
  "error.connector.onePasswordCliForbidden":
    "لا يسمح لك حساب 1Password بإنشاء الخزنة المشتركة أو حساب خدمة. اطلب هذا الإذن من مالك الحساب أو مسؤوله، أو اطلب منه رمز حساب خدمة وانقر «استخدام رمز».",
  "error.connector.onePasswordUnexpected": "أرسل 1Password إجابة غير متوقعة: {detail}",
  "error.connector.onePasswordTokenRejected": "لم يقبل 1Password رمز حساب الخدمة.",
  "error.connector.onePasswordUnreachable":
    "تعذّر على Pokebots الاتصال بـ 1Password. تحقق من الاتصال بالإنترنت، ثم حاول مرة أخرى.",
  "error.connector.onePasswordRateLimited": "تلقّى 1Password طلبات كثيرة جدًا. انتظر بضع دقائق، ثم حاول مرة أخرى.",
  "error.connector.onePasswordNoVault": "لا يمكن لحساب الخدمة قراءة أي خزنة. امنحه الوصول إلى خزنة، ثم حاول مرة أخرى.",
  "error.connector.onePasswordFileUnreadable": "ملف اتصال 1Password غير قابل للقراءة.",
  "error.connector.onePasswordFileTooLarge": "ملف اتصال 1Password كبير جدًا.",
  "error.connector.onePasswordMachineNeedsConnection": "اربط 1Password على هذا الحاسوب أولًا.",
  "error.connector.onePasswordMachineChooseAccount":
    "سجّلت 1Password CLI الدخول إلى أكثر من حساب. افصل 1Password على هذا الحاسوب، واربطه مرة أخرى عبر CLI، واختر حسابًا.",
  "error.connector.onePasswordMachineUnreachable":
    "لا يستطيع Pokebots الوصول إلى الخادم. تأكد من أنه متصل، ثم حاول مرة أخرى.",
  "error.connector.onePasswordMachineNotConnected": "لم يتصل الخادم بـ 1Password.",
  "error.connector.bitwardenFailed":
    "تعذّرت قراءة Bitwarden. ثبّت bw CLI، وسجّل الدخول، وافتح قفله، وأنشئ مجلدًا واحدًا باسم Shared with Pokebots. اتصل بمفتاح جلسة جديد.",
  "error.connector.bitwardenCliMissing":
    "لا يجد Pokebots واجهة سطر أوامر Bitwarden. ثبّت bw وتأكد أنه يعمل في طرفية جديدة، ثم اتصل مرة أخرى.",
  "error.connector.bitwardenFolderMissing":
    "يجب أن يحتوي Bitwarden على مجلد واحد فقط باسم Shared with Pokebots. أنشئه أو احذف المجلد الزائد، ثم اتصل مرة أخرى.",
  "error.connector.bitwardenHostInput":
    "أدخل عنوان خادم HTTPS، وclient_id وclient_secret لمفتاح API، وكلمة المرور الرئيسية.",
  "error.connector.bitwardenHostFailed":
    "تعذّر فتح Bitwarden على هذا الخادم. تحقق من عنوان الخادم ومفتاح API وكلمة المرور الرئيسية، وتأكد من وجود مجلد واحد باسم Shared with Pokebots. ثم اتصل مرة أخرى.",
  "error.connector.bitwardenCliInstallFailed":
    "تعذّر تثبيت Bitwarden CLI على هذا الخادم. تحقق من اتصاله بالشبكة، ثم اتصل مرة أخرى.",
  "error.connector.bitwardenFileUnreadable": "ملف اتصال Bitwarden غير قابل للقراءة.",
  "error.connector.passwordManagerUnknown": "لا يعرف Pokebots مدير كلمات المرور هذا.",
  "error.connector.passwordManagerMethod": "لا يمكن توصيل مدير كلمات المرور هذا بهذه الطريقة.",
  "error.connector.passwordManagerNoSignIn": "لا توجد صفحة تسجيل دخول مفتوحة. اتصل مرة أخرى.",
  "error.connector.protonPassFailed": "تعذّر توصيل Proton Pass. اتصل مرة أخرى.",
  "error.connector.protonPassCliInstallFailed": "تعذّر تثبيت Proton Pass CLI. تحقق من اتصال الشبكة، ثم اتصل مرة أخرى.",
  "error.connector.protonPassPlan":
    "لا تسمح خطة Proton الخاصة بك باستخدام Proton Pass CLI. غيّر الخطة، ثم اتصل مرة أخرى.",
  "error.connector.protonPassPlanMissing":
    "لا تتضمن خطة Proton الخاصة بك Proton Pass CLI. تحتاج إلى خطة Proton تتضمن Pass Plus. غيّر الخطة، ثم اتصل مرة أخرى.",
  "error.connector.protonPassExpired": "انتهى الوصول إلى Proton Pass. اتصل مرة أخرى.",
  "error.connector.protonPassKeyInvalid": "أدخل مفتاح وصول Proton Pass يبدأ بـ pst_.",
  "error.connector.protonPassExtraPassword": "كلمة المرور الإضافية غير صحيحة. أدخلها مرة أخرى.",
  "error.connector.protonPassExtraPasswordNotAsked": "لم يطلب Proton Pass كلمة مرور إضافية.",
  "error.connector.protonPassFileUnreadable": "ملف اتصال Proton Pass غير قابل للقراءة.",
  "error.connector.protonPassSignInTimeout": "استغرق تسجيل الدخول إلى Proton وقتًا طويلاً. اتصل مرة أخرى.",
  "error.connector.protonPassSetupFailed":
    "تعذّر إنشاء الخزنة Shared with Pokebots أو مفتاح الوصول الخاص بها في Proton Pass. اتصل مرة أخرى.",
  "error.connector.keeperFailed": "تعذّر توصيل Keeper. اتصل مرة أخرى.",
  "error.connector.keeperCliInstallFailed": "تعذّر تثبيت Keeper Commander. تحقق من اتصال الشبكة، ثم اتصل مرة أخرى.",
  "error.connector.keeperPassword": "البريد الإلكتروني أو كلمة المرور الرئيسية غير صحيحة.",
  "error.connector.keeperCode": "الرمز غير صحيح. أدخله مرة أخرى.",
  "error.connector.keeperCodeNotAsked": "لم يطلب Keeper رمزًا.",
  "error.connector.keeperNotApproved": "لم تتم الموافقة على هذا الجهاز في Keeper بعد. وافق عليه، ثم اضغط «متابعة».",
  "error.connector.keeperExpired": "انتهت جلسة Keeper على هذا الكمبيوتر. اتصل مرة أخرى.",
  "error.connector.keeperPlan":
    "لا يسمح مسؤول Keeper لديك باستخدام Keeper Commander لهذا الحساب. اطلب منه السماح به، ثم اتصل مرة أخرى.",
  "error.connector.keeperSso": "لا يمكن بعد توصيل حسابات Keeper التي تسجّل الدخول عبر SSO.",
  "error.connector.keeperTwoFactorUnsupported":
    "لا تقبل طريقة التحقق بخطوتين في هذا الحساب رمزًا يُكتب. أضف تطبيق مصادقة أو رسائل نصية في Keeper، ثم اتصل مرة أخرى.",
  "error.connector.keeperLocked": "قفل Keeper هذا الحساب أو هذا الجهاز. افتح Keeper لإلغاء القفل، ثم اتصل مرة أخرى.",
  "error.connector.keeperThrottled": "يطلب Keeper الانتظار بضع دقائق قبل تسجيل الدخول التالي. اتصل مرة أخرى لاحقًا.",
  "error.connector.keeperPersistentLogin":
    'أوقف مسؤول Keeper خيار "Stay logged in" الذي يحتاجه Pokebots. اطلب منه السماح به، ثم اتصل مرة أخرى.',
  "error.connector.keeperSignInTimeout": "استغرق تسجيل الدخول إلى Keeper وقتًا طويلاً. اتصل مرة أخرى.",
  "error.connector.keeperFileUnreadable": "ملف اتصال Keeper غير قابل للقراءة.",
  "error.connector.keeperKsmToken":
    "هذا ليس رمز وصول لمرة واحدة من Keeper Secrets Manager. أنشئ رمزًا جديدًا لهذا الجهاز والصقه.",
  "error.connector.keeperKsmTokenRejected":
    "لم يقبل Keeper رمز الوصول لمرة واحدة. يعمل الرمز مرة واحدة وينتهي بعد 60 دقيقة. أنشئ رمزًا جديدًا لهذا الجهاز.",
  "error.connector.keeperKsmRevoked":
    "أزال Keeper Secrets Manager وصول هذا الجهاز. أنشئ رمزًا جديدًا له على الكمبيوتر الذي أعدّ Keeper.",
  "error.connector.keeperKsmFailed": "لم يستجب Keeper Secrets Manager. حاول مرة أخرى لاحقًا.",
  "error.connector.keeperKsmOff":
    "Keeper Secrets Manager غير مفعّل لهذا الحساب. يفعّل مسؤول Keeper إضافة Secrets Manager في Admin Console. ثم حاول مرة أخرى.",
  "error.connector.keeperKsmPrivateFolder":
    "يحتوي مخزنك على مجلد خاص باسم “{folder}”. أعد تسميته، ثم حاول مرة أخرى: ينشئ Pokebots مجلدًا مشتركًا بهذا الاسم.",
  "error.connector.keeperAccountNeeded": "سجّل الدخول إلى Keeper بحسابك على هذا الكمبيوتر أولًا.",
} as const satisfies PartialTranslation<typeof source>;
