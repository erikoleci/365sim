// The provider sends the player here when he leaves a game. Inside the game frame: tell the casino page to close it.
if (window.parent !== window) window.parent.postMessage('ag-return', window.location.origin);
else window.location.replace('/');
