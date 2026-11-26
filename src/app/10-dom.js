/* =========================================================
   DOM ELEMENTS
   ========================================================= */

const authScreen = document.getElementById("authScreen");
const appScreen = document.getElementById("appScreen");

const authForm = document.getElementById("authForm");

const nameInput = document.getElementById("nameInput");
const usernameInput = document.getElementById("usernameInput");
const loginIdentifierInput = document.getElementById("loginIdentifierInput");
const emailInput = document.getElementById("emailInput");
const passwordInput = document.getElementById("passwordInput");
const confirmPasswordInput = document.getElementById("confirmPasswordInput");

const authSubmit = document.getElementById("authSubmit");
const toggleAuth = document.getElementById("toggleAuth");
const authMessage = document.getElementById("authMessage");
const googleAuthBtn = document.getElementById("googleAuthBtn");
const forgotPasswordBtn = document.getElementById("forgotPasswordBtn");

const userList = document.getElementById("userList");
const searchUsers = document.getElementById("searchUsers");

const myName = document.getElementById("myName");
const myAvatar = document.getElementById("myAvatar");
const myStatus = document.getElementById("myStatus");

const logoutBtn = document.getElementById("logoutBtn");

const emptyChat = document.getElementById("emptyChat");
const chatPanel = document.getElementById("chatPanel");

const chatName = document.getElementById("chatName");
const chatAvatar = document.getElementById("chatAvatar");
const chatStatus = document.getElementById("chatStatus");

const messagesEl = document.getElementById("messages");

const messageForm = document.getElementById("messageForm");
const messageInput = document.getElementById("messageInput");
const typingIndicator = document.getElementById("typingIndicator");
const emojiBtn = document.getElementById("emojiBtn");
const emojiPicker = document.getElementById("emojiPicker");
const isChatPage = Boolean(appScreen);
const chatNavBtn = document.getElementById("chatNavBtn");
const updatesNavBtn = document.getElementById("updatesNavBtn");
const updatesPanel = document.getElementById("updatesPanel");
const closeUpdatesBtn = document.getElementById("closeUpdatesBtn");
const notificationsPanel = document.getElementById("notificationsPanel");
const notificationsBtn = document.getElementById("notificationsBtn");
const closeNotificationsBtn = document.getElementById("closeNotificationsBtn");
const addFriendBtn = document.getElementById("addFriendBtn");
const addFriendPanel = document.getElementById("addFriendPanel");
const closeAddFriendBtn = document.getElementById("closeAddFriendBtn");
const addFriendSearch = document.getElementById("addFriendSearch");
const addFriendResults = document.getElementById("addFriendResults");
const notificationsList = document.getElementById("notificationsList");
const adminNavBtn = document.getElementById("adminNavBtn");
// AI elements removed: aiNavBtn, aiPanel, closeAiBtn, aiForm, aiInput, aiMessages, floatingAiBtn.
const reportUserBtn = document.getElementById("reportUserBtn");
const chatInfoBtn = document.getElementById("chatInfoBtn");

// Right slide-in user details drawer (block / mute / report)
const userPanel = document.getElementById("userPanel");
const userPanelBackdrop = document.getElementById("userPanelBackdrop");
const userPanelCloseBtn = document.getElementById("userPanelCloseBtn");
const upRoleBadge = document.getElementById("upRoleBadge");
const chatRoleBadge = document.getElementById("chatRoleBadge");
const ppRoleBadge = document.getElementById("ppRoleBadge");
const profilePreviewRole = document.getElementById("profilePreviewRole");
const upAvatar = document.getElementById("upAvatar");
const upName = document.getElementById("upName");
const upUsername = document.getElementById("upUsername");
const upOnlinePill = document.getElementById("upOnlinePill");
const upMemberSince = document.getElementById("upMemberSince");
const upBioSection = document.getElementById("upBioSection");
const upBio = document.getElementById("upBio");
const upMuteRow = document.getElementById("upMuteRow");
const upMuteToggle = document.getElementById("upMuteToggle");
const upBlockBtn = document.getElementById("upBlockBtn");
const upUnfriendBtn = document.getElementById("upUnfriendBtn");
const upReportBtn = document.getElementById("upReportBtn");
const upUnblockHint = document.getElementById("upUnblockHint");

const verificationModal = document.getElementById("verificationModal");

// Public profile preview modal + report modal (static in chat.html)
const publicProfileModal = document.getElementById("publicProfileModal");
const publicProfileBackdrop = document.getElementById("publicProfileBackdrop");
const publicProfileCloseBtn = document.getElementById("publicProfileCloseBtn");
const ppAvatar = document.getElementById("ppAvatar");
const ppName = document.getElementById("ppName");
const ppUsername = document.getElementById("ppUsername");
const ppOnlinePill = document.getElementById("ppOnlinePill");
const ppBio = document.getElementById("ppBio");
const ppBioSection = document.getElementById("ppBioSection");
const ppWebsite = document.getElementById("ppWebsite");
const ppWebsiteSection = document.getElementById("ppWebsiteSection");
const ppMemberSince = document.getElementById("ppMemberSince");
const ppReportBtn = document.getElementById("ppReportBtn");

const reportModal = document.getElementById("reportModal");
const reportBackdrop = document.getElementById("reportBackdrop");
const reportCloseBtn = document.getElementById("reportCloseBtn");
const reportTargetLabel = document.getElementById("reportTargetLabel");
const reportReasonInput = document.getElementById("reportReasonInput");
const reportSubmitBtn = document.getElementById("reportSubmitBtn");
const reportCancelBtn = document.getElementById("reportCancelBtn");

// Own profile page modal
const profilePage = document.getElementById("profilePage");
const profilePageBackdrop = document.getElementById("profilePageBackdrop");
const profilePageCloseBtn = document.getElementById("profilePageCloseBtn");
const profileAvatarLarge = document.getElementById("profileAvatarLarge");
const profilePhotoBtn = document.getElementById("profilePhotoBtn");
const profilePhotoInput = document.getElementById("profilePhotoInput");
const profileRemovePhotoBtn = document.getElementById("profileRemovePhotoBtn");
const profilePreviewName = document.getElementById("profilePreviewName");
const profileMemberSince = document.getElementById("profileMemberSince");
const profileProvider = document.getElementById("profileProvider");
const profileVerified = document.getElementById("profileVerified");
const profilePreviewUsername = document.getElementById("profilePreviewUsername");
const profileEmailInput = document.getElementById("profileEmailInput");
const profileNameInput = document.getElementById("profileNameInput");
const profileUsernameInput = document.getElementById("profileUsernameInput");
const profileUsernameHint = document.getElementById("profileUsernameHint");
const profileSaveBtn = document.getElementById("profileSaveBtn");
const profilePageMessage = document.getElementById("profilePageMessage");
const profileViewPublicBtn = document.getElementById("profileViewPublicBtn");
const profileNavBtnEl = document.getElementById("profileNavBtn");
const verificationEmailAddress = document.getElementById("verificationEmailAddress");
const verificationStatus = document.getElementById("verificationStatus");
const verifyCodeBtn = document.getElementById("verifyCodeBtn");
const resendCodeBtn = document.getElementById("resendCodeBtn");
const verificationSignOutBtn = document.getElementById("verificationSignOutBtn");
const verificationCloseBtn = document.getElementById("verificationCloseBtn");

