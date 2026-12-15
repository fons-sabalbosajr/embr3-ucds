import React, { useEffect, useState } from "react";
import { Result, Avatar, Tooltip } from "antd";
import { initializeSocket } from "../../../api/socketService";

const MBU = ({ currentUser }) => {
  const [mbuViewers, setMbuViewers] = useState([]);
  const canViewDataHistory = currentUser?.capabilities?.canViewDataHistory === true;

  useEffect(() => {
    if (!currentUser?.username) return;

    // The tab's one connection: a second, never closed, was left behind by each visit.
    const socket = initializeSocket();

    const joinUserToMbu = () => {
      socket.emit("joinMbu", {
        user: {
          username: currentUser.username,
          avatar: currentUser.avatar || currentUser.avatarUrl,
          name: currentUser.name,
        },
      });
    };

    joinUserToMbu();

    const mbuViewersHandler = (updatedViewers) => {
      setMbuViewers(updatedViewers);
    };

    const handleConnect = () => {
      joinUserToMbu();
    };

    socket.on("mbuViewers", mbuViewersHandler);
    socket.on("connect", handleConnect);

    return () => {
      socket.emit("leaveMbu");
      socket.off("mbuViewers", mbuViewersHandler);
      socket.off("connect", handleConnect);
    };
  }, [currentUser]);

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", marginBottom: 16 }}>
        <h3 style={{ margin: 0, marginRight: 12 }}>Manila Bay Pipeline</h3>
        {canViewDataHistory && mbuViewers.length > 0 && (
          <Avatar.Group
            max={{ count: 3 }}
            maxStyle={{ color: "#f56a00", backgroundColor: "#fde3cf", fontSize: 11 }}
            size={24}
          >
            {mbuViewers.map((user) => (
              <Tooltip key={user.username} title={<span style={{ fontSize: "10px" }}>{`${user.username} is here`}</span>}>
                <Avatar src={user.avatar} style={{ marginLeft: 2, verticalAlign: "middle" }}>
                  {!user.avatar && user.username ? user.username[0].toUpperCase() : ""}
                </Avatar>
              </Tooltip>
            ))}
          </Avatar.Group>
        )}
      </div>
      <Result
        status="404"
        title="404"
        subTitle="Sorry, the page you visited is under development."
      />
    </div>
  );
};
export default MBU;
