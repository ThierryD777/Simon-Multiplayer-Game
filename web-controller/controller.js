const controllerIdElement = document.getElementById('controllerId');
const params = new URLSearchParams(window.location.search);
let controllerId = params.get('id');
let mqttMessagePrefix = window.__ENV__.MQTT_MESSAGE_PREFIX || 'simon/game/';
let isGameActive = false;
let expectedSequence = [];
let playerInput = [];
let isPlayerTurn = false;
let inputStartTime = null;
let inputCompleted = false;
let currentRound = null;
let inputTopics = "simon/game/input";
let maxTime = null;
let countdownInterval = null;
let playerName = null;
const buttonEndGame= document.getElementById('logout');

buttonEndGame.addEventListener("click", () => {
    myPublishMessage("simon/game/disconnect", JSON.stringify({ controllerId: controllerId }), false);
    window.close()
 })
// Generate controller ID if not provided

if (!controllerId) {
    controllerId = 'web-' + Math.random().toString(36).substring(2, 8);
    params.set('id', controllerId);
    window.history.replaceState({}, '', `${window.location.pathname}?${params.toString()}`);
}
controllerIdElement.innerText = controllerId;

window.addEventListener("unload", () => {

    const data = JSON.stringify({ controllerId: controllerId });
    //navigator.sendBeacon("http://localhost:8080/api/controller/disconnect", data);
    myPublishMessage("simon/game/disconnect", data, false);

});

// MQTT client setup
const client = mqtt.connect("ws://" + window.__ENV__.MQTT_BROKER_URL + ":" + window.__ENV__.MQTT_BROKER_PORT, {
    clientId: controllerId,
    username: window.__ENV__.MQTT_USERNAME,
    password: window.__ENV__.MQTT_PASSWORD,
    will: {
        topic: mqttMessagePrefix +"simon/game/disconnect",
        payload: JSON.stringify({ controllerId: controllerId }),
        qos: 1,
        retain: false
    }
});

client.on('connect', () => {
    console.log('✅ Connected to MQTT broker');
    client.subscribe(mqttMessagePrefix + 'simon/game/' + controllerId + '/+', err => {
        if (err) {
            console.error('❌ Subscribe Fehler:', err);
        } else {
            console.log(`📡 Subscribed to: simon/game/${controllerId}/+`);
            myPublishMessage("simon/game/registerController", controllerId,false);
        }
    });
});


client.on('error', (err) => {
    console.error('MQTT Fehler:', err);
});

client.on('close', () => {
    console.log('MQTT Verbindung geschlossen');
});

client.on('offline', () => {
    console.log('MQTT Client offline');
});

// Handle color button clicks
document.querySelectorAll(".color-button").forEach(btn => {
    btn.addEventListener("click", () => {
        if (!isGameActive) {
            const color = btn.getAttribute("data-color");
            if (color === "green") {
                myPublishMessage("simon/game/player/status", "true", true);
                if(playerName){
                    updateLCD('Welcome', 'to', 'Simon', `${playerName}`)
                }

            } else if (color === "red") {
                myPublishMessage("simon/game/player/status", "false", true);

            }
            return;
        }
        if (!isPlayerTurn) return;

        const color = btn.getAttribute("data-color");
        playerInput.push(color.toUpperCase());
        verifyPlayerInput();

        btn.classList.add('active');
        playTone(btn.getAttribute("data-tone"));
        setTimeout(() => btn.classList.remove('active'), 300);
    });
});

// Reset input state
function resetInput() {
    if (countdownInterval) {
        clearInterval(countdownInterval);
        countdownInterval = null;
        console.debug("Cleared countdown interval");
    }
    inputCompleted = false;
    inputStartTime = null;
    maxTime = null;
    currentRound = null;
    playerInput = [];
    showCountdownOnDisplay(0);
    console.debug("Input state reset");
}

// Verify player input
function verifyPlayerInput() {
    const currentIndex = playerInput.length - 1;
    if (playerInput[currentIndex] !== expectedSequence[currentIndex]) {
        const inputEndTime = Date.now();
        const inputDuration = inputEndTime - inputStartTime;
        handleWrongInput(inputDuration);
    } else {
        handleCorrectSequence();
    }
}

// Handle wrong input
function handleWrongInput(inputDuration) {
    isGameActive = false;
    isPlayerTurn = false;
    updateLCD('Wrong input!', '', '', 'Game over!');
    flashButtons('#e74c3c');
    sendPlayerInput(playerInput, inputDuration, true);
    resetInput();
}

// Handle correct sequence
function handleCorrectSequence() {
    if (playerInput.length === expectedSequence.length) {
        inputCompleted = true;
        const inputEndTime = Date.now();
        const inputDuration = inputEndTime - inputStartTime;
        console.debug("Input duration:", inputDuration);
        sendPlayerInput(playerInput, inputDuration, false);
        updateLCD('Correct!', 'Next round...', '', '');
        myPublishMessage("simon/game/player/status", "true", true);
        flashButtons('#2ecc71');
        if (countdownInterval) {
            clearInterval(countdownInterval);
            countdownInterval = null;
            showCountdownOnDisplay(0);
        }
    }
}

// Send player input to backend
function sendPlayerInput(inputArray, duration, isFinished) {
    const message = {
        input: inputArray,
        timeInMillis: duration,
        complete: isFinished
    };
    myPublishMessage(inputTopics, JSON.stringify(message), true);
}

// Handle MQTT messages
client.on('message', (topic, messageBuffer) => {
    const raw = messageBuffer.toString();
    let msg;
    try {
        msg = JSON.parse(raw);
    } catch (e) {
        console.error('❌ Fehler beim Parsen der Nachricht:', e);
        return;
    }
    console.debug(`📥 Message received [${topic}]:`, msg);

    if (topic === mqttMessagePrefix + `simon/game/${controllerId}/info`) {
        updateLCD('Game', 'starts', 'in', '3s...');
        console.log('ℹ️ Info:', msg.info);
    } else if (topic === mqttMessagePrefix + `simon/game/${controllerId}/start`) {
        handleTopics(msg);
    } else if (topic === mqttMessagePrefix + `simon/game/${controllerId}/sequence`) {
        handleTopics(msg);

    } else if (topic === mqttMessagePrefix + `simon/game/${controllerId}/playerData`) {
        playerName= msg.playerName;
        updateLCD('Welcome', 'to', 'Simon', `${msg.playerName}` , `Press green for ready state`);
    }else if (topic === mqttMessagePrefix + `simon/game/${controllerId}/playerElimination`) {
        const {round, totalMoveTime, score }=msg
    updateLCD(`Game over!`, `Round: ${round}`, `Total time: ${totalMoveTime}ms`, `Score: ${score}`,`Press green for ready state`);

}

});

// Handle start and sequence topics
function handleTopics(msg) {
    const { round, sequence, inputTimeLimit } = msg;
    if (isGameActive && currentRound === round) {
        console.debug(`Ignoring duplicate round ${round} message`);
        return;
    }
    resetInput(); // Clear previous state
    isGameActive = true;
    currentRound = round;
    expectedSequence = sequence;
    maxTime = Math.floor(inputTimeLimit / 1000);
    playColorSequence(sequence, round);
}

// Play color sequence and start timer
async function playColorSequence(colors, currentRound) {
    isGameActive = true;
    isPlayerTurn = false;

    for (const color of colors) {
        const button = document.querySelector(`.color-button[data-color="${color.toLowerCase()}"]`);
        if (button) {
            button.classList.add("active");
            const tone = parseInt(button.getAttribute("data-tone"), 10);
            playTone(tone);
            await new Promise(resolve => setTimeout(resolve, 400));
            button.classList.remove("active");
            await new Promise(resolve => setTimeout(resolve, 100));
        }
    }

    isPlayerTurn = true;
    playerInput = [];
    let timeLeft = maxTime;
    updateLCD(`Round: ${currentRound}`, "Your turn!", `Time: ${maxTime}s`, `Left: ${timeLeft}s`);

    inputStartTime = Date.now();
    console.debug("StartTime:", inputStartTime);
    if (countdownInterval) {
        clearInterval(countdownInterval);
        console.debug("Cleared existing countdown interval");
    }
    countdownInterval = setInterval(() => {
        timeLeft--;
        showCountdownOnDisplay(timeLeft);
        if (timeLeft <= 0) {
            clearInterval(countdownInterval);
            countdownInterval = null;
            if (!inputCompleted) {
                console.debug("Input not completed:", inputCompleted);
                handleFailure("Timeout - Eingabe nicht abgeschlossen");
            } else {
                resetInput();
            }
        }
    }, 1000);
}

// Handle failure
function handleFailure(reason) {
    console.log("Spieler hat verloren:", reason);
    isGameActive = false;
    isPlayerTurn = false;
    const inputDuration = Date.now() - inputStartTime;
    sendPlayerInput(playerInput, inputDuration, true);
    resetInput();
    updateLCD(reason, '', '', 'Game over!');
    flashButtons('#e74c3c');
}

// Update LCD display
function updateLCD(textLine1, textLine2, textLine3, textLine4, textLine5) {
    const lines = document.querySelectorAll('.lcd-line');
    lines[0].textContent = textLine1 || '';
    lines[1].textContent = textLine2 || '';
    lines[2].textContent = textLine3 || '';
    lines[3].textContent = textLine4 || '';
    lines[4].textContent= textLine5 || '';
}

// Show countdown on display
function showCountdownOnDisplay(timeLeft) {
    const lines = document.querySelectorAll('.lcd-line');
    lines[3].textContent = timeLeft ? `${timeLeft}s` : '';
}

// Publish MQTT message
function myPublishMessage(topic, message, appendControllerId = false) {
    let fullTopic = mqttMessagePrefix + topic;
    if (appendControllerId) {
        fullTopic += `/${controllerId}`;
    }
    client.publish(fullTopic, message);
    console.debug(`📤 Published to ${fullTopic}:`, message);
}

// Play tone for button press
function playTone(frequency, duration = 300) {
    const context = new (window.AudioContext || window.webkitAudioContext)();
    const oscillator = context.createOscillator();
    const gainNode = context.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.value = frequency;
    oscillator.connect(gainNode);
    gainNode.connect(context.destination);
    oscillator.start();
    setTimeout(() => {
        oscillator.stop();
        context.close();
    }, duration);
}

// Flash buttons for feedback
function flashButtons(color) {
    const buttons = document.querySelectorAll('.color-button');
    buttons.forEach(btn => {
        const originalColor = btn.style.backgroundColor;
        btn.style.backgroundColor = color;
        setTimeout(() => {
            btn.style.backgroundColor = originalColor;
        }, 500);
    });
}

// Handle key mappings
const keyMap = {
    q: "green",
    w: "red",
    a: "yellow",
    s: "blue"
};
document.addEventListener("keydown", (event) => {
    const color = keyMap[event.key.toLowerCase()];
    if (color) {
        document.querySelector(`.color-button[data-color="${color}"]`)?.click();
    }
});

updateLCD('Welcome', 'to', 'Simon');